-- Reuse the unique purchase as the grant. Its item key is copied from
-- the locked attempt by fulfill_checkout. No Vault unlock or fallback.
alter table public.checkout_attempts
  drop constraint checkout_attempts_purpose_check,
  drop constraint checkout_attempts_check,
  add column transaction_locale text,
  add column music_retry_hash text,
  add constraint checkout_product check (
    (purpose='tip' and item_slug is null)
    or (purpose='vault_unlock' and item_slug is not null)
    or (purpose='music_download' and item_slug is not null
        and item_slug ~ '^music-[a-z0-9-]+$' and fan_id is not null
        and payment_mode is not distinct from 'test' and not analytics_consent
        and transaction_locale is not null and transaction_locale in ('en','es')
        and music_retry_hash is not null and music_retry_hash ~ '^[0-9a-f]{64}$')
  );
