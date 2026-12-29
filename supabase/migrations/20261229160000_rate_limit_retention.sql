begin;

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
