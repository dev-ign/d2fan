-- Daily totals only. The catalog allowlist lives at the service boundary.
create table public.release_counters (
  artist_id text not null,
  release_id text not null check (release_id ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
  day date not null default ((now() at time zone 'America/New_York')::date),
  traffic text not null check (traffic in ('12_uvas_nye_2027','instagram_paid','instagram_organic','youtube_organic','referral','direct','unknown')),
  event_type text not null,
  platform text not null,
  n bigint not null default 1 check (n>0),
  primary key (artist_id,release_id,day,traffic,event_type,platform),
  check (traffic <> '12_uvas_nye_2027' or release_id='12-uvas'),
  check ((event_type='streaming_click' and platform in ('spotify','appleMusic','youtube','amazonMusic','tidal'))
    or (event_type in ('release_view','preview_start','preview_complete') and platform=''))
);
alter table public.release_counters enable row level security;
revoke all on public.release_counters from public, anon, authenticated, service_role;
grant select on public.release_counters to service_role;

create function public.increment_release_counter(p_artist text,p_release text,p_traffic text,p_event text,p_platform text)
returns void language sql security definer set search_path='' as $$
  insert into public.release_counters as c(artist_id,release_id,traffic,event_type,platform)
  values(p_artist,p_release,p_traffic,p_event,p_platform)
  on conflict (artist_id,release_id,day,traffic,event_type,platform)
  do update set n=c.n+1;
$$;
revoke all on function public.increment_release_counter(text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.increment_release_counter(text,text,text,text,text) to service_role;

-- Keep the existing report contract and all historical attribution intact.
alter function public.artist_studio_landing_pages(text,integer,text) rename to studio_landing_sessions;
create function public.artist_studio_landing_pages(p_artist text,p_days integer,p_release_id text)
returns jsonb language sql stable security invoker set search_path='' as $$
  select public.studio_landing_sessions(p_artist,p_days,p_release_id) ||
    case when p_release_id is null then '{}'::jsonb else jsonb_build_object(
      'aggregate', jsonb_build_object(
        'first_day',(select min(day) from public.release_counters where artist_id=p_artist and release_id=p_release_id),
        'rows',coalesce((
          select jsonb_agg(jsonb_build_object('day',day,'traffic',traffic,'event',event_type,'platform',platform,'n',n)
            order by day,traffic,event_type,platform)
          from public.release_counters
          where artist_id=p_artist and release_id=p_release_id and p_days in (7,30,90)
          and day between (now() at time zone 'America/New_York')::date-(p_days-1)
            and (now() at time zone 'America/New_York')::date
        ),'[]'::jsonb)
      )
    ) end;
$$;
revoke all on function public.artist_studio_landing_pages(text,integer,text) from public,anon,authenticated;
grant execute on function public.artist_studio_landing_pages(text,integer,text) to service_role;
