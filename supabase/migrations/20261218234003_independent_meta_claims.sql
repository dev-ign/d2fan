begin;
set local lock_timeout = '5s';

-- Only an explicitly measured NEW capture may enqueue a Lead. Use the same
-- request lock and legacy RPCs so a later replay cannot opt an old action in.
create function public.capture_measured_fan(
  p_artist text,p_request uuid,p_email text,p_language text,p_source text,
  p_first jsonb,p_last jsonb,p_opt_in boolean,p_fingerprint text,p_reward_id text
) returns uuid language plpgsql security invoker set search_path='' as $$
declare f uuid; fresh boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_request::text,0));
  fresh := not exists(select 1 from public.capture_requests where id=p_request);
  if p_reward_id is null then
    f := public.capture_fan(p_artist,p_request,p_email,p_language,p_source,p_first,p_last,p_opt_in,p_fingerprint);
  else
    f := public.capture_fan_with_reward(p_artist,p_request,p_email,p_language,p_first,p_last,p_opt_in,p_fingerprint,p_reward_id);
  end if;
  if fresh then
    insert into public.delivery_jobs(artist_id,fan_id,kind,dedupe_key,payload)
    values(p_artist,f,'meta','meta:capture:'||p_request,
      jsonb_build_object('event','Lead','eventId','capture:'||p_request));
  end if;
  return f;
end $$;
revoke all on function public.capture_measured_fan(text,uuid,text,text,text,jsonb,jsonb,boolean,text,text)
  from public,anon,authenticated;
grant execute on function public.capture_measured_fan(text,uuid,text,text,text,jsonb,jsonb,boolean,text,text)
  to service_role;

-- Keep the existing service-only claim and fencing by attempt number. Allow
-- the capture response (including its cancellation token) to arrive first.
create or replace function public.claim_jobs() returns setof public.delivery_jobs
language plpgsql security definer set search_path='' as $$
begin
  update public.delivery_jobs set status='failed', lease_until=null, last_error='attempt_limit'
  where id in (
    select id from public.delivery_jobs where kind='meta' and status='processing'
    and attempts>=6 and lease_until<now() order by lease_until for update skip locked limit 10
  );
  return query update public.delivery_jobs
  set status='processing', attempts=attempts+1, lease_until=clock_timestamp()+interval '2 minutes'
  where id in (
    select id from public.delivery_jobs where kind='meta' and quarantined_at is null
    and created_at <= now()-interval '1 minute'
    and ((status='pending' and available_at<=now()) or (status='processing' and lease_until<now()))
    and attempts<6 order by available_at,id for update skip locked limit 10
  ) returning *;
end $$;

-- Lead consent is action-specific. Withdrawal cancels that exact job. For
-- checkout-derived events also check the original attempt in case a withdrawal
-- updated consent but was interrupted before cancelling the queued jobs.
create function public.meta_dispatch_allowed(p_job uuid,p_attempt integer)
returns boolean language sql stable security invoker set search_path='' as $$
select exists (
  select 1 from public.delivery_jobs j
  where j.id=p_job and j.kind='meta' and j.attempts=p_attempt and j.status='processing'
    and j.lease_until>now() and j.quarantined_at is null
    and j.dedupe_key='meta:' || (j.payload->>'eventId')
    and case j.payload->>'event'
      when 'Lead' then exists (
        select 1 from public.capture_requests r
        where r.id=split_part(j.dedupe_key,':',3)::uuid and j.dedupe_key='meta:capture:'||r.id
          and r.artist_id=j.artist_id and r.fan_id=j.fan_id)
      when 'InitiateCheckout' then exists (
        select 1 from public.checkout_attempts a
        where a.id=split_part(j.dedupe_key,':',3)::uuid and j.dedupe_key='meta:checkout:'||a.id
          and a.artist_id=j.artist_id and a.fan_id=j.fan_id and a.analytics_consent)
      else exists (
        select 1 from public.purchases p join public.checkout_attempts a on a.id=p.checkout_attempt_id
        where p.id=split_part(j.dedupe_key,':',3)::uuid and p.artist_id=j.artist_id and p.fan_id=j.fan_id
          and a.analytics_consent and a.fan_id=j.fan_id and a.artist_id=j.artist_id
          and j.dedupe_key=case j.payload->>'event'
            when 'Purchase' then 'meta:purchase:'||p.id
            when 'VaultUnlock' then 'meta:unlock:'||p.id end)
    end
);
$$;
revoke all on function public.meta_dispatch_allowed(uuid,integer) from public,anon,authenticated;
grant execute on function public.meta_dispatch_allowed(uuid,integer) to service_role;
notify pgrst, 'reload schema';
commit;
