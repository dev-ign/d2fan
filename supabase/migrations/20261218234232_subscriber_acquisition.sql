begin;
set local lock_timeout = '5s';

-- NULL denotes pre-rollout data. Keep the immutable last touch with the
-- capture event, never reconstruct it from the fan's current last touch.
alter table public.capture_requests add column subscription_outcome text
  check (subscription_outcome in ('excluded','eligible','new','returning')
    and (subscription_outcome not in ('new','returning') or email_consent_status is not distinct from 'confirmed'));
create unique index capture_first_subscription on public.capture_requests(fan_id)
  where subscription_outcome='new';
create index capture_artist_date on public.capture_requests(artist_id,created_at);

-- Retain existing request locks, grant writer, token lifetime, ACLs and job keys.
create or replace function public.capture_fan(p_artist text,p_request uuid,p_email text,p_language text,p_source text,p_first jsonb,p_last jsonb,p_opt_in boolean,p_fingerprint text)
returns uuid language plpgsql security definer set search_path='' as $$
declare f uuid; prior public.capture_requests; latest_status text; latest_at timestamptz;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 select * into prior from public.capture_requests where id=p_request;
 if found then
  if prior.fingerprint <> p_fingerprint or prior.artist_id <> p_artist then raise exception 'request_conflict'; end if;
  return prior.fan_id;
 end if;
 -- The unique identity upsert also locks an existing fan. A first capture must
 -- establish that same identity before it can create any consent authorization.
 insert into public.fans(artist_id,email_normalized,preferred_language,first_touch_source,first_touch_release_slug,first_touch_utm,last_touch_utm)
 values(p_artist,p_email,p_language,p_source,p_first->>'release',p_first,p_last)
 on conflict(artist_id,email_normalized) do update set last_touch_utm=case when excluded.last_touch_utm='{}'::jsonb then fans.last_touch_utm else excluded.last_touch_utm end,
 first_touch_utm=case when fans.first_touch_utm='{}'::jsonb then excluded.first_touch_utm else fans.first_touch_utm end,
 first_touch_release_slug=coalesce(fans.first_touch_release_slug,excluded.first_touch_release_slug),updated_at=now()
 returning id into f;
 select status,captured_at into latest_status,latest_at from public.consent_records
 where fan_id=f and channel='email' and purpose='marketing' order by captured_at desc,id desc limit 1;
 insert into public.capture_requests(id,artist_id,fan_id,fingerprint,created_at,email_consent_status,subscription_outcome)
 values(p_request,p_artist,f,p_fingerprint,now(),case when p_opt_in then 'pending' end,
   case when p_opt_in and latest_status is distinct from 'granted' then 'eligible' else 'excluded' end);
 insert into public.fan_events(artist_id,fan_id,event_type,event_id,source,release_slug,metadata)
 values(p_artist,f,'fan_captured','capture:'||p_request,p_source,p_first->>'release',jsonb_build_object('lastTouch',p_last));
 if p_opt_in and latest_status is distinct from 'granted' then
  insert into public.consent_records(artist_id,fan_id,channel,purpose,status,consent_text_version,capture_source,captured_at)
  values(p_artist,f,'email','marketing','pending','2026-10-23',p_source,
   greatest(clock_timestamp(),latest_at+interval '1 microsecond'));
 end if;
 if p_source='stay_close' or p_opt_in then
  insert into public.delivery_jobs(artist_id,fan_id,kind,dedupe_key,payload)
  values(p_artist,f,'capture','capture:'||p_request,jsonb_build_object('confirm',p_opt_in,'magnet',p_source='stay_close')) on conflict do nothing;
 end if;
 return f;
end $$;

create or replace function public.update_email_consent(p_artist text,p_fan uuid,p_status text,p_request uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare latest_status text; latest_at timestamptz; changed_at timestamptz;
begin
 if p_status is null or p_status not in ('granted','revoked') then raise exception 'invalid_status'; end if;
 -- All authorization creation, consumption and invalidation serialize here.
 -- Never create a fan or a consent row on behalf of an unknown token subject.
 perform 1 from public.fans where id=p_fan and artist_id=p_artist for update;
 if not found then return false; end if;
 if p_status='granted' then
  update public.capture_requests set email_consent_status='confirmed'
  where id=p_request and artist_id=p_artist and fan_id=p_fan
   and email_consent_status='pending'
   and date_trunc('second',created_at)+interval '48 hours'>clock_timestamp();
  if not found then return false; end if;
 else
  update public.capture_requests set email_consent_status='revoked'
  where artist_id=p_artist and fan_id=p_fan and email_consent_status='pending';
 end if;
 select status,captured_at into latest_status,latest_at from public.consent_records
 where fan_id=p_fan and channel='email' and purpose='marketing' order by captured_at desc,id desc limit 1;
 if latest_status=p_status then return true; end if;
 -- Preserve append-only history and its existing reader ordering even when a
 -- waiting transaction began earlier, or two changes share a clock tick.
 changed_at:=greatest(clock_timestamp(),latest_at+interval '1 microsecond');
 if p_status='granted' then
  -- Only the request causing a transition gets credit. Concurrent links
  -- serialize on the fan and hit the no-change return above.
  update public.capture_requests set subscription_outcome=case when exists (
    select 1 from public.fans where id=p_fan and email_verified_at is not null
  ) or exists (
    select 1 from public.consent_records where fan_id=p_fan and channel='email'
      and purpose='marketing' and status='granted'
  ) then 'returning' else 'new' end
  where id=p_request and fan_id=p_fan and artist_id=p_artist and subscription_outcome='eligible';
  perform d2c_consent_private.insert_grant(p_artist,p_fan,changed_at);
  update public.fans set email_verified_at=coalesce(email_verified_at,changed_at) where id=p_fan;
  insert into public.delivery_jobs(artist_id,fan_id,kind,dedupe_key) values(p_artist,p_fan,'welcome','welcome:'||p_fan) on conflict do nothing;
 else
  insert into public.consent_records(artist_id,fan_id,channel,purpose,status,consent_text_version,capture_source,captured_at,revoked_at)
  values(p_artist,p_fan,'email','marketing','revoked','2026-10-23','verified_link',changed_at,changed_at);
 end if;
 insert into public.fan_events(artist_id,fan_id,event_type,event_id) values(p_artist,p_fan,'consent_updated',gen_random_uuid()::text);
 return true;
end $$;

-- Same Studio RPC, filters and Eastern dates. Captures and anonymous traffic
-- are separate aggregates. Never join a session to a contact.
create or replace function public.artist_studio_landing_pages(
  p_artist text, p_days integer, p_release_id text
) returns jsonb language sql stable security invoker set search_path = '' as $$
with settings as (
  select (now() at time zone 'America/New_York')::date as through_day
  where p_days in (7, 30, 90)
), captures as (
  select r.subscription_outcome as outcome,
    r.subscription_outcome='eligible' and r.email_consent_status='pending'
      and date_trunc('second',r.created_at)+interval '48 hours'>now()
      and not public.email_permission(r.fan_id) as pending,
    case when r.subscription_outcome is not null then e.metadata->'lastTouch' end as touch
  from public.capture_requests r cross join settings s
  join public.fan_events e on e.event_id='capture:'||r.id and e.artist_id=r.artist_id
    and e.fan_id=r.fan_id and e.event_type='fan_captured'
  where r.artist_id=p_artist
    and r.created_at between ((s.through_day-(p_days-1))::timestamp at time zone 'America/New_York') and now()
), dimensions as (
  select outcome,pending,touch->>'release' as release_id,touch->>'utm_source' as source,
    touch->>'utm_medium' as medium,touch->>'utm_campaign' as campaign,
    touch->>'utm_content' as content,touch->>'utm_id' as campaign_id
  from captures where p_release_id is null or touch->>'release'=p_release_id
), acquisition as (
  select grouping(release_id)=1 as total, release_id,source,medium,campaign,content,campaign_id,
    count(*) as captures, count(*) filter (where outcome is null) as legacy,
    count(*) filter (where outcome in ('eligible','new','returning')) as opt_ins,
    count(*) filter (where pending) as pending,
    count(*) filter (where outcome in ('new','returning')) as confirmations,
    count(*) filter (where outcome='new') as acquired
  from dimensions
  group by grouping sets ((release_id,source,medium,campaign,content,campaign_id),())
), ranked as (
  select * from acquisition where not total
  order by acquired desc, confirmations desc, captures desc, release_id,source,medium,campaign,content,campaign_id
  limit 101
), events as (
  select e.release_id, e.session_id, e.event_type, e.platform,
    e.utm_source, e.utm_medium, e.utm_campaign, e.utm_content, e.utm_term, e.utm_id,
    (e.created_at at time zone 'America/New_York')::date as day
  from public.landing_page_events e cross join settings s
  where e.artist_id = p_artist
    and (p_release_id is null or e.release_id = p_release_id)
    and e.created_at >= ((s.through_day - (p_days - 1))::timestamp at time zone 'America/New_York')
    and e.created_at <= now()
), coverage as (
  select min(created_at) as first_event_at
  from public.landing_page_events
  where artist_id = p_artist
    and (p_release_id is null or release_id = p_release_id)
    and created_at between now() - interval '180 days' and now()
), session_activity as (
  select release_id, session_id,
    count(*) filter (where event_type = 'release_view') as views,
    count(*) filter (where event_type = 'streaming_click') as clicks,
    count(*) filter (where event_type = 'preview_start') as starts,
    count(*) filter (where event_type = 'preview_complete') as completions
  from events
  group by release_id, session_id
), rollup as (
  select release_id,
    coalesce(sum(views), 0) as views,
    coalesce(sum(clicks), 0) as clicks,
    coalesce(sum(starts), 0) as preview_starts,
    coalesce(sum(completions), 0) as preview_completions,
    count(*) filter (where views > 0) as sessions,
    count(*) filter (where views > 0 and clicks > 0) as clicked_sessions,
    count(*) filter (where views > 0 and starts > 0) as preview_sessions,
    count(*) filter (where views > 0 and starts > 0 and clicks > 0) as preview_and_click_sessions
  from session_activity
  group by grouping sets ((release_id), ())
), days as (
  select through_day - day_offset as day
  from settings cross join generate_series(0, p_days - 1) as offsets(day_offset)
), daily as (
  select d.day,
    count(*) filter (where e.event_type = 'release_view') as views,
    count(*) filter (where e.event_type = 'streaming_click') as clicks
  from days d left join events e on e.day = d.day
  group by d.day
), platforms as (
  select platform, count(*) as clicks from events
  where event_type = 'streaming_click'
  group by platform
), attributed_sessions as (
  select utm_source as source, utm_medium as medium, utm_campaign as campaign,
    utm_content as content, utm_term as term, utm_id as campaign_id,
    count(*) filter (where event_type = 'release_view') as views,
    count(*) filter (where event_type = 'streaming_click') as clicks
  from events
  where event_type in ('release_view', 'streaming_click')
  group by utm_source, utm_medium, utm_campaign, utm_content, utm_term, utm_id,
    release_id, session_id
), traffic as (
  select source, medium, campaign, content, term, campaign_id,
    sum(views) as views, sum(clicks) as clicks,
    count(*) filter (where views > 0) as sessions,
    count(*) filter (where views > 0 and clicks > 0) as clicked_sessions
  from attributed_sessions
  group by source, medium, campaign, content, term, campaign_id
  order by sum(views) desc, sum(clicks) desc, source, medium, campaign, content, term, campaign_id
  limit 101
)
select jsonb_build_object(
  'as_of', now(),
  'acquisition', jsonb_build_object(
    'totals', (select to_jsonb(a)-'total' from acquisition a where total),
    'groups', coalesce((select jsonb_agg(to_jsonb(g)-'total' order by acquired desc, confirmations desc,
      captures desc, release_id,source,medium,campaign,content,campaign_id)
      from (select * from ranked limit 100) g),'[]'::jsonb),
    'truncated', (select count(*)>100 from ranked)
  ),
  'has_events', (select first_event_at is not null from coverage),
  'first_event_at', (select first_event_at from coverage),
  'totals', (select to_jsonb(r) - 'release_id' from rollup r where release_id is null),
  'releases', coalesce((select jsonb_agg(to_jsonb(r) order by r.release_id)
    from rollup r where release_id is not null), '[]'::jsonb),
  'daily_eastern', coalesce((select jsonb_agg(to_jsonb(d) order by d.day) from daily d), '[]'::jsonb),
  'platforms', coalesce((select jsonb_agg(to_jsonb(p) order by p.clicks desc, p.platform)
    from platforms p), '[]'::jsonb),
  'traffic', coalesce((select jsonb_agg(to_jsonb(t)
    order by t.views desc, t.clicks desc, t.source, t.medium, t.campaign, t.content, t.term, t.campaign_id)
    from (select * from traffic limit 100) t), '[]'::jsonb),
  'traffic_truncated', (select count(*) > 100 from traffic)
);
$$;

create or replace function public.artist_studio_content_acquisition(p_artist text, p_id uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
select jsonb_build_object('requests', count(e.event_id), 'contacts', count(distinct e.fan_id),
  'acquired', count(r.id))
from public.studio_content_placements p
join public.studio_content_ideas i on i.artist_id = p.artist_id and i.id = p.idea_id
left join public.fan_events e on e.artist_id = p.artist_id
  and e.event_type = 'fan_captured' and e.metadata ->> 'rewardId' = 'la_cultura_wallpapers'
  and left(e.metadata -> 'lastTouch' ->> 'utm_content', 7) = 'studio_'
  and e.metadata -> 'lastTouch' ->> 'utm_content' =
    'studio_' || translate(replace(p.id::text, '-', ''), '0123456789abcdef', 'abcdefghijklmnop')
  and e.metadata -> 'lastTouch' ->> 'utm_campaign' = i.campaign_id
  and e.metadata -> 'lastTouch' ->> 'utm_source' = case split_part(p.format, '_', 1)
    when 'ig' then 'instagram' when 'tt' then 'tiktok' when 'yt' then 'youtube' end
  and e.metadata -> 'lastTouch' ->> 'utm_medium' = 'organic_social'
  and e.metadata -> 'lastTouch' ->> 'landing_path' = '/music/' || i.release_slug
  and e.created_at >= i.created_at
left join public.capture_requests r on r.fan_id=e.fan_id and r.artist_id=e.artist_id
  and r.subscription_outcome='new' and e.event_id='capture:'||r.id
where p.artist_id = p_artist and p.id = p_id and i.campaign_id is not null
group by p.id;
$$;

notify pgrst, 'reload schema';
commit;
