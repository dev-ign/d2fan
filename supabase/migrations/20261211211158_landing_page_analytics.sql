create table public.landing_page_events (
  event_id uuid primary key,
  artist_id text not null,
  release_id text not null check (release_id ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
  session_id uuid not null,
  event_type text not null check (
    event_type in ('release_view', 'streaming_click', 'preview_start', 'preview_complete')
  ),
  platform text check (
    (event_type = 'streaming_click' and platform is not null
      and platform in ('spotify', 'appleMusic', 'youtube', 'amazonMusic', 'tidal'))
    or (event_type <> 'streaming_click' and platform is null)
  ),
  utm_source varchar(100),
  utm_medium varchar(100),
  utm_campaign varchar(100),
  utm_content varchar(100),
  utm_term varchar(100),
  utm_id varchar(100),
  created_at timestamptz not null default now()
);

alter table public.landing_page_events enable row level security;
revoke all on public.landing_page_events from public, anon, authenticated, service_role;
grant select on public.landing_page_events to service_role;
grant insert (event_id, artist_id, release_id, session_id, event_type, platform,
  utm_source, utm_medium, utm_campaign, utm_content, utm_term, utm_id)
  on public.landing_page_events to service_role;

create index landing_page_events_artist_date
  on public.landing_page_events (artist_id, created_at);
create index landing_page_events_release_date
  on public.landing_page_events (artist_id, release_id, created_at);

-- The Studio Edge Function verifies the owner and MFA before calling this report.
create function public.artist_studio_landing_pages(
  p_artist text, p_days integer, p_release_id text
) returns jsonb language sql stable security invoker set search_path = '' as $$
with settings as (
  select (now() at time zone 'America/New_York')::date as through_day
  where p_days in (7, 30, 90)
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

revoke all on function public.artist_studio_landing_pages(text, integer, text)
  from public, anon, authenticated, service_role;
grant execute on function public.artist_studio_landing_pages(text, integer, text)
  to service_role;
