import { readFile, readdir } from "node:fs/promises";
import assert from "node:assert/strict";
import { runRefundConcurrencyTests } from "./refund_concurrency.mjs";
import { testEmailDatabase } from "./email_database.mjs";
// Set PHASE1_PGLITE_MODULE to an absolute installed module path if using temporary tools.
const { PGlite } = await import(
  process.env.PHASE1_PGLITE_MODULE || "@electric-sql/pglite"
);
const db = new PGlite();
await db.exec(
  "create role anon; create role authenticated; create role service_role; create schema storage; create table storage.buckets(id text primary key,name text,public boolean);",
);
const migrationDirectory = new URL("../migrations/", import.meta.url);
for (const name of (await readdir(migrationDirectory))
  .filter((name) => name.endsWith(".sql"))
  .sort()) {
  const migration = await readFile(new URL(name, migrationDirectory), "utf8");
  // Embedded Postgres supplies gen_random_uuid natively but doesn't bundle pgcrypto.
  await db.exec(
    migration.replace("create extension if not exists pgcrypto;", ""),
  );
}
const delivery = async (lease = null, sent = false) =>
  (
    await db.query(
      "select public.streaming_delivery(repeat('a',64),$1,$2) as result",
      [lease, sent],
    )
  ).rows[0].result;
const firstLease = await delivery();
assert.equal(await delivery(), "busy");
assert.equal(await delivery(firstLease), "finished");
const nextLease = await delivery();
assert.equal(await delivery(firstLease, true), "stale");
assert.equal(await delivery(nextLease, true), "finished");
assert.equal(await delivery(), "sent");
for (const role of ["anon", "authenticated", "service_role"])
  assert.equal(
    (
      await db.query(
        "select has_function_privilege($1,'public.streaming_delivery(text,timestamptz,boolean)','execute') as ok",
        [role],
      )
    ).rows[0].ok,
    role === "service_role",
  );
// Cleanup must preserve active abuse protection and stay owner-only.
await db.exec(`insert into public.rate_limits values
  ('expired', 12, now() - interval '8 days'),
  ('renewed', 12, now() - interval '1 minute')`);
const checkRate = async () =>
  (await db.query("select public.check_rate('renewed', 1) as ok")).rows[0].ok;
assert.equal(await checkRate(), true);
for (const expected of [1, 0]) {
  const result = await db.query(
    "select public.purge_expired_rate_limits()::int as removed",
  );
  assert.equal(result.rows[0].removed, expected);
}
assert.equal(await checkRate(), false);
for (const role of ["anon", "authenticated", "service_role"]) {
  const access = await db.query(
    "select has_function_privilege($1, 'public.purge_expired_rate_limits()', 'execute') as allowed",
    [role],
  );
  assert.equal(access.rows[0].allowed, false);
}

const artist = "jona-ferreira";
const request = crypto.randomUUID();
const capture = (fingerprint = "fingerprint") =>
  db.query("select capture_fan($1,$2,$3,$4,$5,$6,$7,$8,$9) as id", [
    artist,
    request,
    "fan@example.com",
    "es",
    "stay_close",
    { utm_source: "instagram" },
    { utm_source: "instagram" },
    true,
    fingerprint,
  ]);
const fan = (await capture()).rows[0].id;
const captureSnapshot = () =>
  db.query(`select jsonb_build_array(
    ${[
      "fans",
      "capture_requests",
      "consent_records",
      "fan_events",
      "delivery_jobs",
      "delivery_job_audit",
    ]
      .map(
        (table) =>
          `(select jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text) from public.${table} r)`,
      )
      .join(",")}
  ) as state`);
const capturedState = (await captureSnapshot()).rows;
assert.equal((await capture()).rows[0].id, fan);
assert.deepEqual((await captureSnapshot()).rows, capturedState);
await assert.rejects(capture("changed-fingerprint"), {
  code: "P0001",
  message: "request_conflict",
});
assert.deepEqual((await captureSnapshot()).rows, capturedState);
await db.query("select capture_fan($1,$2,$3,$4,$5,$6,$7,$8,$9)", [
  artist,
  crypto.randomUUID(),
  "fan@example.com",
  "en",
  "support_modal",
  { utm_source: "other" },
  { utm_source: "other" },
  false,
  "second",
]);
assert.equal(
  (await db.query("select count(*)::int as n from fans")).rows[0].n,
  1,
);
assert.equal(
  (await db.query("select first_touch_utm from fans")).rows[0].first_touch_utm
    .utm_source,
  "instagram",
);
assert.equal(
  (await db.query("select last_touch_utm from fans")).rows[0].last_touch_utm
    .utm_source,
  "other",
);
assert.equal(
  (await db.query("select email_permission($1) as allowed", [fan])).rows[0]
    .allowed,
  false,
);
await db.query("select update_email_consent($1,$2,$3,$4)", [
  artist,
  fan,
  "granted",
  request,
]);
assert.equal(
  (await db.query("select email_permission($1) as allowed", [fan])).rows[0]
    .allowed,
  true,
);
const attempt = crypto.randomUUID();
await db.query(
  "insert into checkout_attempts(id,artist_id,fan_id,purpose,item_slug,amount_minor,currency,stripe_session_id,analytics_consent,meta_context) values($1,$2,$3,'vault_unlock','accion-wallpaper',500,'usd','cs_test',true,$4)",
  [attempt, artist, fan, { userAgent: "Checkout/1" }],
);
await assert.rejects(
  db.query("select fulfill_checkout($1,$2,$3,$4,$5,$6,$7)", [
    "evt_bad",
    "checkout.session.completed",
    attempt,
    "cs_test",
    "pi_test",
    100,
    "usd",
  ]),
);
assert.equal(
  (await db.query("select count(*)::int as n from purchases")).rows[0].n,
  0,
);
const fulfill = (event) =>
  db.query("select fulfill_checkout($1,$2,$3,$4,$5,$6,$7)", [
    event,
    "checkout.session.completed",
    attempt,
    "cs_test",
    "pi_test",
    500,
    "usd",
  ]);
await fulfill("evt_1");
await fulfill("evt_1");
await fulfill("evt_2");
for (const table of ["purchases", "vault_unlocks"])
  assert.equal(
    (await db.query(`select count(*)::int as n from ${table}`)).rows[0].n,
    1,
  );
assert.equal(
  (
    await db.query(
      "select count(*)::int as n from delivery_jobs where kind='purchase'",
    )
  ).rows[0].n,
  1,
);
await db.query("select refund_purchase($1,$2,$3)", [
  "evt_refund",
  "pi_test",
  true,
]);
await fulfill("evt_late");
assert.equal(
  (await db.query("select status from vault_unlocks")).rows[0].status,
  "revoked",
);
assert.equal(
  (await db.query("select status from purchases")).rows[0].status,
  "refunded",
);
const tip = crypto.randomUUID();
await db.query(
  "insert into checkout_attempts(id,artist_id,fan_id,purpose,amount_minor,currency,stripe_session_id) values($1,$2,$3,'tip',1500,'usd','cs_tip')",
  [tip, artist, fan],
);
await db.query("select fulfill_checkout($1,$2,$3,$4,$5,$6,$7)", [
  "evt_tip",
  "checkout.session.completed",
  tip,
  "cs_tip",
  "pi_tip",
  1500,
  "usd",
]);
assert.equal(
  (await db.query("select count(*)::int as n from vault_unlocks")).rows[0].n,
  1,
);
await db.query("select update_email_consent($1,$2,$3)", [
  artist,
  fan,
  "revoked",
]);
assert.equal(
  (await db.query("select email_permission($1) as allowed", [fan])).rows[0]
    .allowed,
  false,
);
// Anonymous and authenticated callers cannot read tables OR call privileged RPCs.
for (const role of ["anon", "authenticated"]) {
  await db.exec(`set role ${role}`);
  for (const table of [
    "fans",
    "purchases",
    "vault_unlocks",
    "fan_events",
    "consent_records",
    "delivery_jobs",
    "checkout_attempts",
  ]) {
    await assert.rejects(db.query(`select * from ${table}`));
    await assert.rejects(db.query(`delete from ${table}`));
  }
  await assert.rejects(db.query("select check_rate($1,$2)", ["bad", 100]));
  await assert.rejects(
    db.query("select update_email_consent($1,$2,$3)", [artist, fan, "granted"]),
  );
  await assert.rejects(
    db.query("select refund_purchase($1,$2,$3)", [
      "forbidden",
      "pi_test",
      true,
    ]),
  );
  await assert.rejects(
    db.query("select fulfill_checkout($1,$2,$3,$4,$5,$6,$7)", [
      "forbidden",
      "checkout.session.completed",
      attempt,
      "cs_test",
      "pi_test",
      500,
      "usd",
    ]),
  );
  await db.exec("reset role");
}
for (const signature of [
  "public.refund_purchase(text,text,boolean)",
  "public.fulfill_checkout(text,text,uuid,text,text,integer,text)",
]) {
  assert.equal(
    (
      await db.query(
        "select has_function_privilege('service_role',$1,'EXECUTE') as allowed",
        [signature],
      )
    ).rows[0].allowed,
    true,
  );
}
assert.equal(
  (
    await db.query(
      "select count(*)::int as n from pg_class where relnamespace='public'::regnamespace and relkind='r' and not relrowsecurity",
    )
  ).rows[0].n,
  0,
);

// Only a genuinely expired attempt with verified current permission gets one reminder.
const reminderFan = (
  await db.query(
    "insert into fans(artist_id,email_normalized,first_touch_source,email_verified_at) values($1,'reminder@example.com','support_modal',now()) returning id",
    [artist],
  )
).rows[0].id;
const reminderRequest = crypto.randomUUID();
await db.query(
  "select capture_fan($1,$2,'reminder@example.com','en','support_modal','{}','{}',true,'reminder')",
  [artist, reminderRequest],
);
await db.query("select update_email_consent($1,$2,$3,$4)", [
  artist,
  reminderFan,
  "granted",
  reminderRequest,
]);
const abandoned = crypto.randomUUID();
await db.query(
  "insert into checkout_attempts(id,artist_id,fan_id,purpose,amount_minor,currency,status,created_at,expires_at) values($1,$2,$3,'tip',1500,'usd','expired',now()-interval '25 hours',now()-interval '1 hour')",
  [abandoned, artist, reminderFan],
);
await db.query("select schedule_reminders()");
await db.query("select schedule_reminders()");
assert.equal(
  (
    await db.query(
      "select count(*)::int as n from delivery_jobs where kind='reminder'",
    )
  ).rows[0].n,
  1,
);
await db.query("select update_email_consent($1,$2,$3)", [
  artist,
  reminderFan,
  "revoked",
]);
const leadRequest = crypto.randomUUID();
const measured = (id, email, optIn, first, last, userAgent = "Lead/1") =>
  db.query(
    "select capture_measured_fan($1,$2,$3,'es','stay_close',$4,$5,$6,'fingerprint',null,$7) as fan",
    [artist, id, email, first, last, optIn, { userAgent }],
  );
const lead = () => measured(leadRequest, "fan@example.com", false, {}, {});
await lead();
await measured(leadRequest, "fan@example.com", false, {}, {}, "Retry/2");
await measured(request, "fan@example.com", true, {}, {});
assert.equal(
  (
    await db.query(
      "select count(*)::int n from delivery_jobs where kind='meta' and payload->>'event'='Lead'",
    )
  ).rows[0].n,
  1,
);
await db.query(
  "insert into delivery_jobs(artist_id,fan_id,kind,dedupe_key,payload) values($1,$2,'meta',$3,$4)",
  [
    artist,
    fan,
    "meta:checkout:" + attempt,
    { event: "InitiateCheckout", eventId: "checkout:" + attempt },
  ],
);
assert.equal((await db.query("select id from claim_jobs()")).rows.length, 0);
await db.query(
  "update delivery_jobs set created_at=now()-interval '2 minutes' where kind='meta'",
);
const claimed = await db.query(
  "select id,kind,dedupe_key,attempts from claim_jobs()",
);
assert.ok(claimed.rows.every((row) => row.kind === "meta"));
const leadJob = claimed.rows.find(
  (row) => row.dedupe_key === "meta:capture:" + leadRequest,
);
const allowed = async (job, attempt = job.attempts) =>
  (
    await db.query("select meta_dispatch_allowed($1,$2) allowed", [
      job.id,
      attempt,
    ])
  ).rows[0].allowed;
const context = async (job, n = job.attempts) =>
  (await db.query("select meta_dispatch_context($1,$2) as ctx", [job.id, n]))
    .rows[0].ctx;
assert.deepEqual(await context(leadJob), { userAgent: "Lead/1" });
assert.equal(await context(leadJob, 0), null);
for (const key of ["checkout", "purchase", "unlock"]) {
  const job = claimed.rows.find((row) =>
    row.dedupe_key.startsWith("meta:" + key + ":"),
  );
  assert.deepEqual(await context(job), { userAgent: "Checkout/1" });
}
assert.equal(await allowed(leadJob), true);
assert.equal(await allowed(leadJob, 0), false);
await db.query("update delivery_jobs set status='skipped' where id=$1", [
  leadJob.id,
]);
await lead();
assert.equal(await allowed(leadJob), false);
assert.equal(await context(leadJob), null);
assert.equal(
  (
    await db.query(
      "select count(*)::int n from capture_requests where meta_context is not null",
    )
  ).rows[0].n,
  0,
);
const purchaseJob = claimed.rows.find((row) =>
  row.dedupe_key.startsWith("meta:purchase:"),
);
assert.equal(await allowed(purchaseJob), true);
await db.query(
  "update checkout_attempts set analytics_consent=false where id=$1",
  [attempt],
);
assert.equal(await allowed(purchaseJob), false);
assert.equal(await context(purchaseJob), null);
await db.query(
  "update delivery_jobs set attempts=6,lease_until=now()-interval '1 minute' where id=$1",
  [purchaseJob.id],
);
const claimedAgain = await db.query("select id from claim_jobs()");
assert.equal(
  (
    await db.query("select status from delivery_jobs where id=$1", [
      purchaseJob.id,
    ])
  ).rows[0].status,
  "failed",
);
const claimedIds = new Set(claimed.rows.map((r) => r.id));
assert.ok(claimedAgain.rows.every((r) => !claimedIds.has(r.id)));
assert.equal(
  (await db.query("select email_permission($1) as allowed", [reminderFan]))
    .rows[0].allowed,
  false,
);

// Refund regressions use independent fans, so every entitlement assertion is
// isolated from the existing capture, consent and support scenarios above.
async function refundFan(artistId = artist) {
  const id = crypto.randomUUID();
  await db.query(
    "insert into fans(id,artist_id,email_normalized,first_touch_source) values($1,$2,$3,'support_modal')",
    [id, artistId, `${id}@example.invalid`],
  );
  return { id, artistId };
}
async function refundPurchase(owner, item = "accion-wallpaper") {
  const id = crypto.randomUUID();
  const session = `cs_${id}`;
  const intent = `pi_${id}`;
  await db.query(
    "insert into checkout_attempts(id,artist_id,fan_id,purpose,item_slug,amount_minor,currency,stripe_session_id) values($1,$2,$3,$4,$5,500,'usd',$6)",
    [
      id,
      owner.artistId,
      owner.id,
      item ? "vault_unlock" : "tip",
      item,
      session,
    ],
  );
  const fulfill = (event = `evt_paid_${id}`) =>
    db.query(
      "select fulfill_checkout($1,'checkout.session.completed',$2,$3,$4,500,'usd')",
      [event, id, session, intent],
    );
  await fulfill();
  const purchaseId = (
    await db.query("select id from purchases where checkout_attempt_id=$1", [
      id,
    ])
  ).rows[0].id;
  return { id: purchaseId, intent, fulfill };
}
const refund = (purchase, full, event = `evt_${crypto.randomUUID()}`) =>
  db.query("select refund_purchase($1,$2,$3)", [event, purchase.intent, full]);
const purchaseState = async (purchase) =>
  (
    await db.query("select status,refunded_at from purchases where id=$1", [
      purchase.id,
    ])
  ).rows[0];
const unlockState = async (owner, item = "accion-wallpaper") =>
  (
    await db.query(
      "select purchase_id,status,revoked_at from vault_unlocks where artist_id=$1 and fan_id=$2 and item_slug=$3",
      [owner.artistId, owner.id, item],
    )
  ).rows[0];

// Partial refunds keep access. Duplicate events do not change timestamps or
// generate additional events; full refunds are terminal even after late success.
{
  const owner = await refundFan();
  const p = await refundPurchase(owner);
  await assert.rejects(refund(p, null), /invalid_refund/);
  assert.deepEqual(await purchaseState(p), {
    status: "paid",
    refunded_at: null,
  });
  const partialEvent = `evt_${crypto.randomUUID()}`;
  await refund(p, false, partialEvent);
  const partial = await purchaseState(p);
  assert.equal(partial.status, "partially_refunded");
  assert.equal((await unlockState(owner)).status, "active");
  await refund(p, false, partialEvent);
  assert.deepEqual(await purchaseState(p), partial);
  await refund(p, true);
  const full = await purchaseState(p);
  await refund(p, false);
  assert.deepEqual(await purchaseState(p), full);
  await refund(p, true);
  await p.fulfill(`evt_late_${crypto.randomUUID()}`);
  assert.deepEqual(await purchaseState(p), full);
  const revoked = await unlockState(owner);
  assert.equal(revoked.status, "revoked");
  assert.ok(revoked.revoked_at);
  assert.equal(
    (
      await db.query(
        "select count(*)::int as n from webhook_events where event_id=$1",
        [partialEvent],
      )
    ).rows[0].n,
    1,
  );
  assert.equal(
    (
      await db.query(
        "select count(*)::int as n from delivery_jobs where dedupe_key=$1",
        [`purchase:${p.id}`],
      )
    ).rows[0].n,
    1,
  );
}

// Exact D1 reproduction: a stale partial refund for fully refunded A must not
// make A a qualifying fallback when B is subsequently fully refunded.
{
  const owner = await refundFan();
  const a = await refundPurchase(owner);
  const b = await refundPurchase(owner);
  await refund(a, true);
  assert.equal((await unlockState(owner)).purchase_id, b.id);
  await refund(b, false);
  await refund(a, false);
  assert.equal((await purchaseState(a)).status, "refunded");
  assert.equal((await unlockState(owner)).status, "active");
  assert.equal((await unlockState(owner)).purchase_id, b.id);
  const fullEvent = `evt_${crypto.randomUUID()}`;
  await refund(b, true, fullEvent);
  const revoked = await unlockState(owner);
  await refund(b, true, fullEvent);
  await refund(b, false);
  await refund(a, true);
  assert.deepEqual(await unlockState(owner), revoked);
  assert.equal(revoked.status, "revoked");
  assert.equal((await purchaseState(b)).status, "refunded");
}

// Refunding a non-owning purchase must preserve A; a genuine new purchase can
// reactivate access, and later refunds for old purchases must preserve that grant.
{
  const owner = await refundFan();
  const a = await refundPurchase(owner);
  const b = await refundPurchase(owner);
  await refund(b, true);
  assert.equal((await unlockState(owner)).purchase_id, a.id);
  assert.equal((await unlockState(owner)).status, "active");
  await refund(a, true);
  const c = await refundPurchase(owner);
  await refund(a, false);
  await refund(b, true);
  const current = await unlockState(owner);
  assert.equal(current.status, "active");
  assert.equal(current.purchase_id, c.id);
  assert.equal(current.revoked_at, null);
}

// Only the same fan, artist and item can preserve access. Tips and other items
// do not qualify, and refunding a tip cannot revoke a valid digital entitlement.
{
  const owner = await refundFan();
  const p = await refundPurchase(owner);
  const otherItem = await refundPurchase(owner, "other-item");
  const tip = await refundPurchase(owner, null);
  const otherFan = await refundFan();
  await refundPurchase(otherFan);
  const otherArtist = await refundFan("another-artist");
  await refundPurchase(otherArtist);
  await refund(tip, true);
  assert.equal((await unlockState(owner)).status, "active");
  await refund(p, true);
  assert.equal((await unlockState(owner)).status, "revoked");
  assert.equal(
    (await unlockState(owner, "other-item")).purchase_id,
    otherItem.id,
  );
  assert.equal((await unlockState(otherFan)).status, "active");
  assert.equal((await unlockState(otherArtist)).status, "active");
}

// A refund delivered before fulfillment must remain retryable: its event is
// recorded only after the purchase exists and the refund can be applied.
{
  const owner = await refundFan();
  const id = crypto.randomUUID();
  const intent = `pi_${id}`;
  const event = `evt_${crypto.randomUUID()}`;
  await db.query(
    "insert into checkout_attempts(id,artist_id,fan_id,purpose,item_slug,amount_minor,currency,stripe_session_id) values($1,$2,$3,'vault_unlock','accion-wallpaper',500,'usd',$4)",
    [id, owner.artistId, owner.id, `cs_${id}`],
  );
  await assert.rejects(
    db.query("select refund_purchase($1,$2,true)", [event, intent]),
    /purchase_not_ready/,
  );
  assert.equal(
    (
      await db.query(
        "select count(*)::int as n from webhook_events where event_id=$1",
        [event],
      )
    ).rows[0].n,
    0,
  );
  await db.query(
    "select fulfill_checkout($1,'checkout.session.completed',$2,$3,$4,500,'usd')",
    [`evt_paid_${id}`, id, `cs_${id}`, intent],
  );
  const p = {
    id: (
      await db.query("select id from purchases where checkout_attempt_id=$1", [
        id,
      ])
    ).rows[0].id,
  };
  await db.query("select refund_purchase($1,$2,true)", [event, intent]);
  assert.equal((await purchaseState(p)).status, "refunded");
  assert.equal((await unlockState(owner)).status, "revoked");
}
const guestAttempt = crypto.randomUUID();
const guestSession = "cs_test_guest";
const guestIntent = "pi_guest";
const insertGuestAttempt = (purpose, session = guestSession) =>
  db.query(
    `insert into checkout_attempts(id,artist_id,purpose,item_slug,amount_minor,currency,stripe_session_id,payment_mode,stripe_account_id,guest_token_hash)
   values($1,$2,$3,case when $3='vault_unlock' then 'accion-wallpaper' end,500,'usd',$4,'test','acct_mock',repeat('a',64))`,
    [guestAttempt, artist, purpose, session],
  );
const beforeGuest = (await captureSnapshot()).rows;
await assert.rejects(
  insertGuestAttempt("vault_unlock"),
  /checkout_attempt_guest_tip/,
);
await assert.rejects(
  insertGuestAttempt("tip", "cs_live_wrong"),
  /checkout_attempt_payment_context/,
);
await insertGuestAttempt("tip");
const fulfillGuest = (event, paymentIntent = guestIntent) =>
  db.query(
    "select fulfill_checkout($1,'checkout.session.completed',$2,$3,$4,500,'usd') as purchase",
    [event, guestAttempt, guestSession, paymentIntent],
  );
const guestPurchase = (await fulfillGuest("evt_guest_paid")).rows[0].purchase;
assert.equal(
  (await fulfillGuest("evt_guest_paid")).rows[0].purchase,
  guestPurchase,
);
await assert.rejects(
  fulfillGuest("evt_guest_other_intent", "pi_unexpected"),
  /payment_mismatch/,
);
await assert.rejects(
  db.query("update purchases set purpose='vault_unlock' where id=$1", [
    guestPurchase,
  ]),
  /purchase_guest_tip/,
);
await db.query("select refund_purchase($1,$2,false)", [
  "evt_guest_partial",
  guestIntent,
]);
assert.equal(
  (await db.query("select status from purchases where id=$1", [guestPurchase]))
    .rows[0].status,
  "partially_refunded",
);
await db.query("select refund_purchase($1,$2,true)", [
  "evt_guest_full",
  guestIntent,
]);
await db.query("select refund_purchase($1,$2,true)", [
  "evt_guest_full",
  guestIntent,
]);
await fulfillGuest("evt_guest_paid_late");
assert.deepEqual(
  (
    await db.query(
      "select status,fan_id,purpose,vault_item_slug from purchases where checkout_attempt_id=$1",
      [guestAttempt],
    )
  ).rows,
  [{ status: "refunded", fan_id: null, purpose: "tip", vault_item_slug: null }],
);
assert.equal(
  (
    await db.query(
      "select count(*)::int as n from webhook_events where event_id='evt_guest_full'",
    )
  ).rows[0].n,
  1,
);
assert.deepEqual((await captureSnapshot()).rows, beforeGuest);
assert.equal(
  (
    await db.query(
      "select count(*)::int as n from vault_unlocks where purchase_id=$1",
      [guestPurchase],
    )
  ).rows[0].n,
  0,
);
assert.equal(
  (
    await db.query("select payment_mode from checkout_attempts where id=$1", [
      attempt,
    ])
  ).rows[0].payment_mode,
  null,
);
console.log(
  "PASS: guest constraints, idempotent payment and refunds, no guest fan, consent, access or delivery side effects.",
);

console.log(
  "PASS: migrations, identity/consent, price mismatch rollback, webhook replay, tip isolation, terminal full refunds, duplicate/stale refunds, multiple qualifying purchases, refund-before-purchase retry, anonymous/authenticated negative access.",
);
const rewardSignature =
  "public.capture_fan_with_reward(text,uuid,text,text,jsonb,jsonb,boolean,text,text)";
for (const role of ["anon", "authenticated", "service_role"]) {
  const { rows } = await db.query(
    "select has_function_privilege($1,$2,'execute') as allowed",
    [role, rewardSignature],
  );
  assert.equal(rows[0].allowed, role === "service_role");
}
const packRequest = crypto.randomUUID();
const touches = {
  release: "sayyouluvme",
  utm_campaign: "sayyouluvme_2026",
  utm_source: "instagram",
};
const packCapture = (id, fingerprint = "wallpaper-test") =>
  db.query("select capture_fan_with_reward($1,$2,$3,$4,$5,$6,$7,$8,$9) as id", [
    artist,
    id,
    "pack@example.com",
    "es",
    touches,
    touches,
    false,
    fingerprint,
    "la_cultura_wallpapers",
  ]);
const packFan = (await packCapture(packRequest)).rows[0].id;
const savedPack = (await captureSnapshot()).rows;
assert.equal((await packCapture(packRequest)).rows[0].id, packFan);
await assert.rejects(packCapture(packRequest, "different"), /request_conflict/);
await assert.rejects(packCapture(request, "fingerprint"), /request_conflict/);
assert.deepEqual((await captureSnapshot()).rows, savedPack);
const packJob = (
  await db.query(
    "select payload from delivery_jobs where fan_id=$1 and dedupe_key=$2",
    [packFan, `capture:${packRequest}`],
  )
).rows[0].payload;
assert.deepEqual(packJob, {
  confirm: false,
  magnet: true,
  rewardId: "la_cultura_wallpapers",
});
const event = (
  await db.query(
    "select release_slug,metadata from fan_events where fan_id=$1 and event_id=$2",
    [packFan, `capture:${packRequest}`],
  )
).rows[0];
assert.deepEqual(event, {
  release_slug: "sayyouluvme",
  metadata: {
    rewardId: "la_cultura_wallpapers",
    firstTouch: touches,
    lastTouch: touches,
  },
});
assert.equal(
  (
    await db.query(
      "select count(*)::int as n from consent_records where fan_id=$1",
      [packFan],
    )
  ).rows[0].n,
  0,
);
console.log(
  "PASS: La Cultura reward-only capture, scoped attribution, replay, legacy conflict and grants.",
);
for (const signature of [
  "public.claim_jobs()",
  "public.meta_dispatch_context(uuid,integer)",
  "public.capture_measured_fan(text,uuid,text,text,text,jsonb,jsonb,boolean,text,text,jsonb)",
  "public.meta_dispatch_allowed(uuid,integer)",
  "public.capture_measured_fan(text,uuid,text,text,text,jsonb,jsonb,boolean,text,text)",
  "public.artist_studio_report(text,text)",
  "public.artist_studio_landing_pages(text,integer,text)",
  "public.studio_landing_sessions(text,integer,text)",
  "public.increment_release_counter(text,text,text,text,text)",
  "public.artist_studio_fans(text,text,integer,integer)",
  "public.artist_studio_content_save(text,uuid,integer,jsonb)",
  "public.artist_studio_content_list(text,date,text,integer,integer)",
  "public.artist_studio_content_acquisition(text,uuid)",
]) {
  for (const role of ["anon", "authenticated", "service_role"]) {
    const result = await db.query(
      "select has_function_privilege($1,$2,'execute') as allowed",
      [role, signature],
    );
    assert.equal(result.rows[0].allowed, role === "service_role");
  }
}
const studioReport = (
  await db.query("select artist_studio_report($1,$2) as report", [
    artist,
    "sayyouluvme_2026",
  ])
).rows[0].report;
assert.deepEqual(studioReport.campaign_totals, {
  requests: 1,
  contacts: 1,
  contacts_with_confirmed_request: 0,
});
assert.deepEqual(studioReport.live_revenue_by_currency, []);
assert.equal(studioReport.reward_requests_30_days, 1);
const directory = async (artistId, search, offset = 0) =>
  (
    await db.query("select artist_studio_fans($1,$2,25,$3) as fans", [
      artistId,
      search,
      offset,
    ])
  ).rows[0].fans;
const searchResult = await directory(artist, "PACK@EXAMPLE.COM");
assert.equal(searchResult.total, 1);
assert.equal(searchResult.items[0].consent, "none");
assert.equal(searchResult.items[0].acquisition_source, "instagram");
assert.equal(searchResult.items[0].first_release, "sayyouluvme");
assert.equal(searchResult.items[0].recent_release, "sayyouluvme");
assert.deepEqual(await directory(artist, "PACK@EXAMPLE.COM", 25), {
  total: 1,
  items: [],
});
assert.deepEqual(await directory("other-artist", "pack"), {
  total: 0,
  items: [],
});
assert.equal((await directory(artist, "%")).total, 0);
console.log(
  "PASS: Studio aggregate and directory scoping, service-only grants, search and pagination.",
);

const pageSession = crypto.randomUUID();
const earlySession = crypto.randomUUID();
const streamingEvent = crypto.randomUUID();
const landingEvent = (
  kind,
  {
    id = crypto.randomUUID(),
    releaseId = "cafe",
    artistId = artist,
    session = pageSession,
    platform = null,
    daysAgo = null,
  } = {},
) =>
  db.query(
    `insert into public.landing_page_events
      (event_id,artist_id,release_id,session_id,event_type,platform,
       utm_source,utm_campaign,created_at)
      values($1,$2,$3,$4,$5,$6,'instagram','cafe_winter',
        coalesce(((now() at time zone 'America/New_York')::date - $7::integer)::timestamp
          at time zone 'America/New_York', now()))
      on conflict (event_id) do nothing`,
    [id, artistId, releaseId, session, kind, platform, daysAgo],
  );
await landingEvent("release_view", { daysAgo: 6 });
await landingEvent("release_view");
await landingEvent("preview_start");
await landingEvent("preview_complete");
await landingEvent("streaming_click", {
  id: streamingEvent,
  platform: "spotify",
});
await landingEvent("streaming_click", {
  id: streamingEvent,
  platform: "tidal",
});
await landingEvent("release_view", { session: earlySession, daysAgo: 7 });
await landingEvent("streaming_click", {
  session: earlySession,
  platform: "appleMusic",
});
await landingEvent("release_view", { releaseId: "shorty" });
await landingEvent("release_view", { artistId: "other-artist" });
await assert.rejects(landingEvent("streaming_click"), { code: "23514" });
const landingReport = async (days, releaseId = null) =>
  (
    await db.query(
      "select public.artist_studio_landing_pages($1,$2,$3) as report",
      [artist, days, releaseId],
    )
  ).rows[0].report;
const increment = (platform = "spotify") =>
  db.query(
    "select public.increment_release_counter($1,'12-uvas','12_uvas_nye_2027','streaming_click',$2)",
    [artist, platform],
  );
await Promise.all([increment(), increment()]);
await assert.rejects(increment("unknown"), { code: "23514" });
const counted = await landingReport(7, "12-uvas");
assert.equal(counted.totals.clicks, 0);
assert.deepEqual(counted.aggregate.rows, [
  {
    day: counted.daily_eastern.at(-1).day,
    traffic: "12_uvas_nye_2027",
    event: "streaming_click",
    platform: "spotify",
    n: 2,
  },
]);
await db.exec("update public.release_counters set day=day-7");
assert.deepEqual((await landingReport(7, "12-uvas")).aggregate.rows, []);
assert.equal((await landingReport(30, "12-uvas")).aggregate.rows[0].n, 2);
const landingWeek = await landingReport(7, "cafe");
assert.deepEqual(landingWeek.totals, {
  views: 2,
  clicks: 2,
  preview_starts: 1,
  preview_completions: 1,
  sessions: 1,
  clicked_sessions: 1,
  preview_sessions: 1,
  preview_and_click_sessions: 1,
});
assert.equal(landingWeek.daily_eastern.length, 7);
assert.equal(landingWeek.daily_eastern[0].views, 1);
assert.deepEqual(landingWeek.platforms, [
  { platform: "appleMusic", clicks: 1 },
  { platform: "spotify", clicks: 1 },
]);
assert.equal(landingWeek.traffic[0].campaign, "cafe_winter");
assert.equal(landingWeek.traffic[0].clicked_sessions, 1);
assert.equal((await landingReport(30, "cafe")).totals.clicked_sessions, 2);
assert.equal((await landingReport(7)).totals.sessions, 2);
const emptyLanding = await landingReport(7, "caramelo");
assert.equal(emptyLanding.totals.views, 0);
assert.equal(emptyLanding.has_events, false);
assert.equal(emptyLanding.first_event_at, null);
assert.deepEqual(emptyLanding.acquisition.groups, []);
assert.equal(emptyLanding.acquisition.totals.opt_ins, 0);

const tagged = {
  release: "cafe",
  utm_campaign: "holiday-exclusive-2026",
  utm_source: "instagram",
  utm_medium: "organic_social",
  utm_content: "story_01",
  utm_id: "holiday",
};
const signUp = async (requestId, touch = tagged, optIn = true) =>
  (
    await db.query(
      "select capture_fan($1,$2,'campaign@example.test','en','stay_close',$3,$4,$5,'test') as id",
      [artist, requestId, {}, touch, optIn],
    )
  ).rows[0].id;
const originalRequest = crypto.randomUUID();
const subscriber = await signUp(originalRequest);
await signUp(originalRequest);
await signUp(crypto.randomUUID(), { ...tagged, utm_content: "reel_01" }, false);
const cohort = async () => (await landingReport(7, "cafe")).acquisition;
assert.equal((await cohort()).totals.pending, 1);
const confirm = async (id) =>
  (
    await db.query("select update_email_consent($1,$2,'granted',$3) as ok", [
      artist,
      subscriber,
      id,
    ])
  ).rows[0].ok;
assert.equal(await confirm(originalRequest), true);
assert.equal(await confirm(originalRequest), false);
const active = crypto.randomUUID();
await signUp(active);
await confirm(active);
await db.query("select update_email_consent($1,$2,'revoked')", [
  artist,
  subscriber,
]);
const renewed = crypto.randomUUID();
await signUp(renewed, { ...tagged, utm_content: "reel_01" });
assert.equal(await confirm(renewed), true);
const { groups, totals } = await cohort();
assert.deepEqual(
  [
    totals.captures,
    totals.opt_ins,
    totals.pending,
    totals.confirmations,
    totals.acquired,
  ],
  [4, 2, 0, 2, 1],
);
assert.deepEqual(
  groups.map((g) => [g.campaign, g.content, g.acquired]),
  [
    [tagged.utm_campaign, "story_01", 1],
    [tagged.utm_campaign, "reel_01", 0],
  ],
);
assert.equal(groups[0].campaign_id, "holiday");
assert.ok(!JSON.stringify(groups).includes("@"));
await signUp(crypto.randomUUID(), {});
assert.ok(
  (await landingReport(7)).acquisition.groups.some(
    (g) => !g.source && !g.release_id,
  ),
);
await db.query(
  "update capture_requests set created_at=now()-interval '8 days' where id=$1",
  [originalRequest],
);
assert.equal((await cohort()).totals.acquired, 0);
assert.equal((await landingReport(30, "cafe")).acquisition.totals.acquired, 1);
for (const role of ["anon", "authenticated"]) {
  await db.exec(`set role ${role}`);
  try {
    await assert.rejects(db.query("select * from public.release_counters"), {
      code: "42501",
    });
    await assert.rejects(increment(), { code: "42501" });
    await assert.rejects(db.query("select * from public.landing_page_events"), {
      code: "42501",
    });
    await assert.rejects(
      db.query("select public.artist_studio_landing_pages($1,7,null)", [
        artist,
      ]),
      { code: "42501" },
    );
  } finally {
    await db.exec("reset role");
  }
}
console.log(
  "PASS: Landing page analytics dates, deduplication, aggregate rates, and private reads.",
);

const placement = "10000000-0000-4000-8000-000000000001";
const placementFields = {
  title: "Performance clip",
  release_slug: "sayyouluvme",
  campaign_id: "sayyouluvme_2026",
  pillar: "Performance",
  language: "es",
  hook: "Escucha esto",
  caption: "Una toma",
  cta: "",
  format: "ig_story",
  status: "ready",
  planned_on: "2026-11-27",
};
const saveContent = async (revision, fields) =>
  (
    await db.query("select artist_studio_content_save($1,$2,$3,$4) as saved", [
      artist,
      placement,
      revision,
      fields,
    ])
  ).rows[0].saved;
const listContent = async (artistId, day, filter = "active") =>
  (
    await db.query(
      "select artist_studio_content_list($1,$2,$3,25,0) as result",
      [artistId, day, filter],
    )
  ).rows[0].result;
const contentAcquisition = async (artistId) =>
  (
    await db.query(
      "select artist_studio_content_acquisition($1,$2) as result",
      [artistId, placement],
    )
  ).rows[0].result;

for (const role of ["anon", "authenticated"]) {
  await db.exec(`set role ${role}`);
  await assert.rejects(db.query("select * from public.studio_content_ideas"), {
    code: "42501",
  });
  await assert.rejects(
    db.query("select * from public.studio_content_placements"),
    { code: "42501" },
  );
  await db.exec("reset role");
}
assert.equal(await saveContent(null, placementFields), true);
assert.equal(await saveContent(null, placementFields), false);
assert.deepEqual((await listContent(artist, "2026-11-30")).items, []);
assert.deepEqual((await listContent("other-artist", null)).items, []);
const weekContent = await listContent(artist, "2026-11-23");
assert.equal(weekContent.week_count, 1);
assert.equal(weekContent.items[0].status, "ready");
assert.equal(weekContent.items[0].published_on, null);
await assert.rejects(
  saveContent(1, { ...placementFields, status: "published" }),
  { code: "23514" },
);
const publishedFields = {
  ...placementFields,
  status: "published",
  published_on: "2026-11-27",
  post_url: "https://www.instagram.com/stories/artist/12345/",
};
assert.equal(await saveContent(1, publishedFields), true);
assert.equal(await saveContent(1, placementFields), false);
assert.equal(
  await saveContent(2, { ...publishedFields, format: "tt_video" }),
  false,
);
assert.equal(
  (await listContent(artist, null, "published")).items[0].revision,
  2,
);
assert.deepEqual(await contentAcquisition(artist), {
  acquired: 0,
  requests: 0,
  contacts: 0,
});
const exactTouch = {
  ...touches,
  utm_source: "instagram",
  utm_medium: "organic_social",
  utm_content: "studio_baaaaaaaaaaaeaaaiaaaaaaaaaaaaaab",
  landing_path: "/music/sayyouluvme",
};
for (const last of [
  exactTouch,
  exactTouch,
  { ...exactTouch, utm_source: "tiktok" },
  touches,
]) {
  await db.query(
    "select capture_fan_with_reward($1,$2,$3,'es',$4,$5,false,'test','la_cultura_wallpapers')",
    [artist, crypto.randomUUID(), "placement@example.test", exactTouch, last],
  );
}
const placementRequest = crypto.randomUUID();
const placed = await db.query(
  "select capture_fan_with_reward($1,$2,'placement@example.test','es',$3,$3,true,'test','la_cultura_wallpapers') as id",
  [artist, placementRequest, exactTouch],
);
await db.query("select update_email_consent($1,$2,'granted',$3)", [
  artist,
  placed.rows[0].id,
  placementRequest,
]);
assert.deepEqual(await contentAcquisition(artist), {
  acquired: 1,
  requests: 3,
  contacts: 1,
});
assert.equal(await contentAcquisition("other-artist"), null);
assert.equal(
  await saveContent(2, { ...publishedFields, status: "archived" }),
  true,
);
assert.deepEqual((await listContent(artist, null)).items, []);
assert.equal(
  (await listContent(artist, null, "archived")).items[0].published_on,
  "2026-11-27",
);
console.log(
  "PASS: Studio content persistence, publication integrity, stale writes, private grants and exact campaign attribution.",
);
for (const role of ["anon", "authenticated"]) {
  await db.exec(`set role ${role}`);
  await assert.rejects(db.query("select * from studio_instagram_connections"), {
    code: "42501",
  });
  await assert.rejects(
    db.query("select studio_reserve_creative_generation('jona-ferreira')"),
    { code: "42501" },
  );
  await db.exec("reset role");
}
await db.query(
  "insert into studio_creative_usage values ($1, date_trunc('month', now() at time zone 'UTC')::date, 99)",
  [artist],
);
const budget = () =>
  db.query("select studio_reserve_creative_generation($1) as used", [artist]);
assert.equal((await budget()).rows[0].used, 100);
assert.equal((await budget()).rows[0].used, null);
await db.query(
  "update studio_content_placements set instagram_media_id='fixture' where id=$1",
  [placement],
);
await db.query(
  "update studio_content_placements set post_url='https://www.instagram.com/stories/artist/9999/' where id=$1",
  [placement],
);
assert.equal(
  (
    await db.query(
      "select instagram_media_id from studio_content_placements where id=$1",
      [placement],
    )
  ).rows[0].instagram_media_id,
  null,
);
console.log(
  "PASS: Studio account grants, capped AI reservation, and cleared association on changed permalink.",
);
// Live admission must not relax tip pricing or accept the wrong merchant.
const musicAttempt = (amount, account, purpose = "music_download") =>
  db.query(
    `insert into checkout_attempts(id,artist_id,fan_id,purpose,item_slug,amount_minor,currency,payment_mode,stripe_account_id,transaction_locale,music_retry_hash)
    values($1,$2,$3,$4,$5,$6,'usd','live',$7,'es',repeat('b',64))`,
    [
      crypto.randomUUID(),
      artist,
      fan,
      purpose,
      purpose === "tip" ? null : "music-cafe",
      amount,
      account,
    ],
  );
const liveMerchant = "acct_1UU9EdFU4mYiUHZF";
await assert.rejects(musicAttempt(99, liveMerchant), /amount_minor_check/);
await assert.rejects(
  musicAttempt(100, liveMerchant, "tip"),
  /amount_minor_check/,
);
await assert.rejects(musicAttempt(100, "acct_wrong"), /checkout_product/);
await musicAttempt(100, liveMerchant);
await musicAttempt(125050, liveMerchant);

// Each completed music purchase independently authorizes its own item.
for (const [index, item] of [
  "music-cafe",
  "music-cafe",
  "music-sayyouluvme",
].entries()) {
  const id = crypto.randomUUID(),
    session = "cs_test_music" + index,
    intent = "pi_music" + index;
  await db.query(
    `insert into checkout_attempts(id,artist_id,fan_id,purpose,item_slug,amount_minor,currency,stripe_session_id,payment_mode,stripe_account_id,transaction_locale,music_retry_hash)
    values($1,$2,$3,'music_download',$4,625,'usd',$5,'test','acct_mock','es',repeat('b',64))`,
    [id, artist, fan, item, session],
  );
  const fulfill = async (event) =>
    (
      await db.query(
        "select fulfill_checkout($1,'checkout.session.completed',$2,$3,$4,625,'usd') as id",
        [event, id, session, intent],
      )
    ).rows[0].id;
  const event = "evt_music" + index;
  const purchase = await fulfill(event);
  assert.equal(await fulfill(event), purchase);
  assert.equal(
    (
      await db.query(
        "select count(*)::int as n from delivery_jobs where dedupe_key=$1 and kind='purchase' and fan_id=$2",
        ["purchase:" + purchase, fan],
      )
    ).rows[0].n,
    1,
  );
  if (index < 2) {
    await db.query("select refund_purchase($1,$2,$3)", [
      "evt_refund_music" + index,
      intent,
      index === 0,
    ]);
    await fulfill(event + "_late");
  }
}
assert.deepEqual(
  (
    await db.query(
      `select vault_item_slug,status from purchases where purpose='music_download' and fan_id=$1 order by stripe_payment_intent_id`,
      [fan],
    )
  ).rows,
  [
    { vault_item_slug: "music-cafe", status: "refunded" },
    { vault_item_slug: "music-cafe", status: "partially_refunded" },
    { vault_item_slug: "music-sayyouluvme", status: "paid" },
  ],
);
console.log(
  "PASS: music fulfillment, delivery deduplication and independent refunds.",
);
await db.close();
const emailDb = new PGlite();
await emailDb.exec(
  "create role anon; create role authenticated; create role service_role; create schema storage; create table storage.buckets(id text primary key,name text,public boolean);",
);
for (const name of (await readdir(migrationDirectory))
  .filter((name) => name.endsWith(".sql"))
  .sort()) {
  await emailDb.exec(
    (await readFile(new URL(name, migrationDirectory), "utf8")).replace(
      "create extension if not exists pgcrypto;",
      "",
    ),
  );
}
await testEmailDatabase(emailDb);
await emailDb.close();
await runRefundConcurrencyTests();
