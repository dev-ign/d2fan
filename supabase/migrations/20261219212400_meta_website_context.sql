begin;
set local lock_timeout = '5s';

-- Keep browser context out of immutable delivery_job_audit payload snapshots.
-- Both source tables already have RLS and service-only data access.
alter table public.capture_requests add column meta_context jsonb;
alter table public.checkout_attempts add column meta_context jsonb;

-- Keep the original signature available during rollout. Serialize with legacy
-- capture and never attach a retry's browser to an earlier action.
create function public.capture_measured_fan(
  p_artist text,p_request uuid,p_email text,p_language text,p_source text,
  p_first jsonb,p_last jsonb,p_opt_in boolean,p_fingerprint text,p_reward_id text,
  p_meta_context jsonb
) returns uuid language plpgsql security invoker set search_path='' as $$
declare f uuid; fresh boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_request::text,0));
  fresh := not exists(select 1 from public.capture_requests where id=p_request);
  f := public.capture_measured_fan(p_artist,p_request,p_email,p_language,p_source,
    p_first,p_last,p_opt_in,p_fingerprint,p_reward_id);
  if fresh and p_meta_context is not null then
    update public.capture_requests set meta_context=p_meta_context where id=p_request;
  end if;
  return f;
end $$;

-- SQL NULL means denied. An empty object means eligible but incomplete.
-- The original eligibility check binds the key, artist, fan, consent and lease.
create function public.meta_dispatch_context(p_job uuid,p_attempt integer)
returns jsonb language sql stable security invoker set search_path='' as $$
  select coalesce(case j.payload->>'event'
    when 'Lead' then (select meta_context from public.capture_requests where id=k.id)
    when 'InitiateCheckout' then (select meta_context from public.checkout_attempts where id=k.id)
    else (select a.meta_context from public.purchases p
          join public.checkout_attempts a on a.id=p.checkout_attempt_id where p.id=k.id)
  end, '{}'::jsonb)
  from public.delivery_jobs j
  cross join lateral (select split_part(j.dedupe_key,':',3)::uuid as id) k
  where j.id=p_job and public.meta_dispatch_allowed(p_job,p_attempt)
$$;

revoke all on function public.capture_measured_fan(text,uuid,text,text,text,jsonb,jsonb,boolean,text,text,jsonb),
  public.meta_dispatch_context(uuid,integer) from public,anon,authenticated;
grant execute on function public.capture_measured_fan(text,uuid,text,text,text,jsonb,jsonb,boolean,text,text,jsonb),
  public.meta_dispatch_context(uuid,integer) to service_role;

-- A Lead has only one consumer. Clear on cancellation and terminal outcomes,
-- including an expired final lease. Checkout context is shared across events.
create function public.clear_lead_context() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  update public.capture_requests set meta_context=null
    where id=split_part(new.dedupe_key,':',3)::uuid and fan_id=new.fan_id
      and artist_id=new.artist_id and meta_context is not null;
  return null;
end $$;
revoke all on function public.clear_lead_context() from public,anon,authenticated,service_role;
create trigger clear_lead_context after update of status on public.delivery_jobs
for each row when (new.kind='meta' and new.dedupe_key like 'meta:capture:%'
  and new.status in ('sent','skipped','failed')) execute function public.clear_lead_context();

notify pgrst, 'reload schema';
commit;
