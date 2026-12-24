-- Retain the existing tip and Vault limits. Only music accepts USD 1 and up.
alter table public.checkout_attempts
  drop constraint checkout_attempts_amount_minor_check,
  drop constraint checkout_product,
  add constraint checkout_attempts_amount_minor_check check (
    case when purpose = 'music_download' then amount_minor between 100 and 99999999
         else amount_minor between 500 and 100000 end
  ),
  add constraint checkout_product check (
    (purpose='tip' and item_slug is null)
    or (purpose='vault_unlock' and item_slug is not null)
    or (purpose='music_download' and item_slug is not null
        and item_slug ~ '^music-[a-z0-9-]+$' and fan_id is not null
        and payment_mode is not null and (payment_mode='test'
          or (payment_mode='live' and stripe_account_id='acct_1UU9EdFU4mYiUHZF'))
        and not analytics_consent
        and transaction_locale is not null and transaction_locale in ('en','es')
        and music_retry_hash is not null and music_retry_hash ~ '^[0-9a-f]{64}$')
  );
