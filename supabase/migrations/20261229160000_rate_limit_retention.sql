begin;

-- Salted event keys share the expiry sweep, never the abuse counter namespace.
-- Only a positive Meta receipt marks delivery. A lost worker holds a short lease.
create function public.streaming_delivery(p_key text, p_lease timestamptz default null,
  p_sent boolean default false) returns text
language plpgsql security definer set search_path = '' as $$
declare k text := 'stream:' || p_key; lease timestamptz;
begin
  if p_key is null or p_key !~ '^[a-f0-9]{64}$' then raise exception 'invalid_request'; end if;
  if p_lease is not null then
    if p_sent then
      update public.rate_limits set count=1, expires_at=now()+interval '1 minute'
        where key=k and count=0 and expires_at=p_lease;
    else
      delete from public.rate_limits where key=k and count=0 and expires_at=p_lease;
    end if;
    return case when found then 'finished' else 'stale' end;
  end if;
  insert into public.rate_limits as r (key,count,expires_at)
    values(k,0,now()+interval '15 seconds')
    on conflict(key) do update set count=0,expires_at=excluded.expires_at
      where r.expires_at <= now()
    returning expires_at into lease;
  if found then return lease::text; end if;
  if exists(select from public.rate_limits where key=k and count=1) then return 'sent'; end if;
  return 'busy';
end $$;
revoke all on function public.streaming_delivery(text,timestamptz,boolean) from public, anon, authenticated;
grant execute on function public.streaming_delivery(text,timestamptz,boolean) to service_role;

-- The one-minute enforcement window and check_rate grants stay unchanged.
create index rate_limits_expiry_idx on public.rate_limits (expires_at);

create function public.purge_expired_rate_limits() returns bigint
language sql security invoker set search_path = '' as $$
  with expired as (
    select key from public.rate_limits
    where expires_at < statement_timestamp()
    for update skip locked
  ), removed as (
    delete from public.rate_limits r using expired e
    where r.key = e.key and r.expires_at < statement_timestamp()
    returning 1
  )
  select count(*) from removed;
$$;
revoke all on function public.purge_expired_rate_limits()
  from public, anon, authenticated, service_role;

-- Hosted Supabase provides supabase_admin. Plain PostgreSQL test databases
-- have no scheduler. Fail the hosted migration if scheduling is unavailable.
do $schedule$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_admin') then
    create extension if not exists pg_cron;
    perform cron.schedule('d2fan-expired-rate-limits', '*/5 * * * *',
      'select public.purge_expired_rate_limits()');
  else
    raise notice 'No Supabase scheduler. Run public.purge_expired_rate_limits() every five minutes as owner.';
  end if;
end
$schedule$;

select public.purge_expired_rate_limits();
commit;
