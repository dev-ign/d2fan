import { liveApprovals, wavMasterBytes } from "../shared/release-commerce.ts";
import { authorizePaymentTest } from "../functions/_shared/payment-test.ts";
import {
  createCheckout,
  checkoutStatus,
  redeemVault,
} from "../functions/_shared/handlers.ts";
import { emailStore, type EmailJob } from "../functions/_shared/email-store.ts";
import { signToken } from "../functions/_shared/security.ts";
import { token } from "../functions/_shared/platform.ts";
import { attemptModeMatches, stripe } from "../functions/_shared/payments.ts";
import { stripeWebhook } from "../functions/stripe-webhook/index.ts";
const secret = "local-unit-tests-only-secret-with-at-least-32-characters";
const req = new Request("http://127.0.0.1:54324/functions/v1/create-checkout", {
  headers: { origin: "http://localhost:5173" },
});
function setup() {
  Deno.env.delete("DENO_DEPLOYMENT_ID");
  for (const [name, value] of Object.entries({
    ACCION_TEST_CHECKOUT: "true",
    ACCION_TEST_TOKEN_SECRET: secret,
    ACCESS_TOKEN_SECRET: secret,
    STRIPE_SECRET_KEY: "sk_test_mock",
    STRIPE_PAYMENT_MODE: "test",
    STRIPE_ACCOUNT_ID: "acct_1UU6trFaxpknY0U7",
    SUPPORT_ENABLED: "true",
    COMMERCE_ENABLED: "false",
    STRIPE_WEBHOOK_SECRET: "whsec_mock",
    PUBLIC_SITE_URL: "http://localhost:5173",
    SUPABASE_URL: "http://localhost:54321",
    SUPABASE_SERVICE_ROLE_KEY: "service-test",
    PRIVATE_FILE_PATHS: '{"accion-wallpaper":"paid/accion-wallpaper-pack.zip"}',
  }))
    Deno.env.set(name, value);
}
function assert(value: unknown): asserts value {
  if (!value) throw new Error("assertion failed");
}
async function denied(fn: () => Promise<unknown>, reason?: string) {
  let rejected = false;
  try {
    await fn();
  } catch (error) {
    if (reason && (!(error instanceof Error) || error.message !== reason))
      throw error;
    rejected = true;
  }
  assert(rejected);
}
async function grant(overrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  return signToken(
    {
      scope: "operator_test",
      sub: "accion-wallpaper",
      artist: "jona-ferreira",
      iat: now,
      exp: now + 3600,
      ...overrides,
    },
    secret,
  );
}
const json = (value: unknown) =>
  new Response(JSON.stringify(value), {
    headers: { "content-type": "application/json" },
  });

async function webhookRequest(event: Record<string, unknown>) {
  const payload = JSON.stringify(event),
    timestamp = Math.floor(Date.now() / 1000),
    encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode("whsec_mock"),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`${timestamp}.${payload}`),
  );
  return new Request("http://localhost", {
    method: "POST",
    headers: {
      "stripe-signature": `t=${timestamp},v1=${Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0")).join("")}`,
    },
    body: payload,
  });
}

Deno.test(
  "test checkout rejects wrong-mode, missing and ambiguous keys before any network or attempt write",
  async () => {
    setup();
    const original = fetch;
    let requests = 0;
    globalThis.fetch = () => {
      requests++;
      throw new Error("network forbidden");
    };
    try {
      for (const key of [
        undefined,
        "",
        "sk_live_mock",
        "rk_live_mock",
        "sk_test_",
        "sk_test_mock ",
        "unknown",
      ]) {
        if (key === undefined) Deno.env.delete("STRIPE_SECRET_KEY");
        else Deno.env.set("STRIPE_SECRET_KEY", key);
        let code = "";
        try {
          await createCheckout(req, {
            guestToken: crypto.randomUUID(),
            requestId: crypto.randomUUID(),
            purpose: "tip",
            amountMinor: 500,
          });
        } catch (error) {
          code = error instanceof Error ? error.message : "";
        }
        assert(code === "payment_configuration");
        assert(
          (
            await stripeWebhook(
              new Request("http://localhost", { method: "POST", body: "{}" }),
            )
          ).status === 503,
        );
      }
      setup();
      for (const [key, value] of [
        ["SUPABASE_URL", "https://ylpioamwlgunckivzwof.supabase.co"],
        ["SUPABASE_URL", "https://unknown.supabase.co"],
        ["STRIPE_ACCOUNT_ID", "acct_1UU9EdFU4mYiUHZF"],
        ["PUBLIC_SITE_URL", "https://jonaferreira.com"],
      ]) {
        Deno.env.set(key, value);
        await denied(() => Promise.resolve(stripe()));
        setup();
      }
      assert(
        !attemptModeMatches(
          {
            payment_mode: null,
            stripe_account_id: null,
            stripe_session_id: "cs_test_legacy",
          },
          { mode: "test", accountId: "acct_1UU6trFaxpknY0U7" },
        ),
      );
      assert(requests === 0);
      for (const key of ["sk_test_mock", "rk_test_mock", "rkcs_test_mock"]) {
        Deno.env.set("STRIPE_SECRET_KEY", key);
        assert(stripe());
      }
      Deno.env.set("STRIPE_PAYMENT_MODE", "live");
      for (const key of ["rkcs_test_mock", "rkcs_live_mock"]) {
        Deno.env.set("STRIPE_SECRET_KEY", key);
        await denied(() => Promise.resolve(stripe()));
      }
    } finally {
      globalThis.fetch = original;
      setup();
    }
  },
);

Deno.test(
  "operator grant requires signature, scope, item, artist, expiry, test key, switch and local origin",
  async () => {
    setup();
    const valid = await grant();
    assert((await authorizePaymentTest(req, valid)).priceMinor === 500);
    for (const value of [
      undefined,
      "forged",
      valid + "x",
      await grant({ scope: "capture" }),
      await grant({ sub: "cafe-studio" }),
      await grant({ artist: "other" }),
      await grant({ exp: 1 }),
      await grant({ exp: Math.floor(Date.now() / 1000) + 7200 }),
    ]) {
      await denied(() => authorizePaymentTest(req, value));
    }
    for (const [name, value] of [
      ["STRIPE_SECRET_KEY", "sk_live_mock"],
      ["ACCION_TEST_CHECKOUT", "false"],
      ["PUBLIC_SITE_URL", "https://example.com"],
    ]) {
      Deno.env.set(name, value);
      await denied(() => authorizePaymentTest(req, valid));
      setup();
    }
    await denied(() =>
      authorizePaymentTest(
        new Request("http://localhost", {
          headers: { origin: "https://example.com" },
        }),
        valid,
      ),
    );
    await denied(() =>
      authorizePaymentTest(new Request("http://localhost"), valid),
    );
  },
);

Deno.test(
  "authorized Acción checkout uses server $5 price and existing ZIP; other packages and arbitrary price fail closed",
  async () => {
    setup();
    const original = fetch;
    const fan = crypto.randomUUID(),
      attempt = crypto.randomUUID();
    const captureToken = await token("capture", fan, 300);
    const operatorTestToken = await grant();
    const body = {
      requestId: attempt,
      captureToken,
      operatorTestToken,
      purpose: "vault_unlock",
      itemSlug: "accion-wallpaper",
      amountMinor: 1,
      analyticsConsent: true,
    };
    let charged = 0,
      signed = 0;
    globalThis.fetch = (input, init) => {
      const url = String(input);
      if (url.includes("/checkout_attempts") && init?.method === "POST") {
        const data = JSON.parse(String(init.body));
        assert(data.analytics_consent === false && !data.meta_context);
        return Promise.resolve(json(null));
      }
      if (url.includes("/storage/v1/object/sign/")) {
        signed++;
        assert(url.endsWith("/vault-private/paid/accion-wallpaper-pack.zip"));
        assert(JSON.parse(String(init?.body)).expiresIn === 300);
        return Promise.resolve(json({ signedURL: "/object/sign/mock" }));
      }
      if (url.includes("/fans"))
        return Promise.resolve(
          json({ email_normalized: "qa+accion-test@example.com" }),
        );
      if (
        url.includes("/checkout_attempts") &&
        (!init?.method || init.method === "GET")
      )
        return Promise.resolve(
          json({
            id: attempt,
            fan_id: fan,
            purpose: "vault_unlock",
            item_slug: "accion-wallpaper",
            amount_minor: 500,
            currency: "usd",
            status: "draft",
            payment_mode: "test",
            stripe_account_id: "acct_1UU6trFaxpknY0U7",
            guest_token_hash: null,
            stripe_session_id: null,
            checkout_url: null,
            created_at: new Date().toISOString(),
            expires_at: new Date(Date.now() + 3600000).toISOString(),
          }),
        );
      if (url.endsWith("/v1/account"))
        return Promise.resolve(json({ id: "acct_1UU6trFaxpknY0U7" }));
      if (url.includes("/checkout/sessions")) {
        charged++;
        assert(
          new Headers(init?.headers).get("Idempotency-Key") ===
            `checkout:${attempt}`,
        );
        const params = new URLSearchParams(String(init?.body));
        assert(params.get("line_items[0][price_data][unit_amount]") === "500");
        assert(params.get("line_items[0][price_data][currency]") === "usd");
        assert(params.get("metadata[test_flow]") === "accion-operator");
        assert(params.get("metadata[fan_id]") === fan);
        assert(params.get("metadata[item_slug]") === "accion-wallpaper");
        assert(
          params
            .get("success_url")
            ?.startsWith("http://localhost:5173/?checkout=return#status="),
        );
        assert(
          params
            .get("cancel_url")
            ?.startsWith("http://localhost:5173/?checkout=cancel#status="),
        );
        return Promise.resolve(
          json({
            id: "cs_test_mock",
            url: "https://checkout.stripe.com/test",
            livemode: false,
            mode: "payment",
            client_reference_id: attempt,
            amount_total: 500,
            currency: "usd",
          }),
        );
      }
      if (url.includes("/checkout_attempts") && init?.method === "PATCH")
        return Promise.resolve(json({ id: attempt }));
      return Promise.resolve(json(null));
    };
    try {
      await denied(() =>
        createCheckout(req, { ...body, operatorTestToken: undefined }),
      );
      await denied(() =>
        createCheckout(req, { ...body, itemSlug: "cafe-studio" }),
      );
      await denied(() => createCheckout(req, { ...body, itemSlug: "unknown" }));
      await denied(() => createCheckout(req, { ...body, purpose: "tip" }));
      assert(charged === 0);
      const result = await createCheckout(req, body);
      assert(result.url === "https://checkout.stripe.com/test");
      assert(Number(charged) === 1 && signed === 1);
    } finally {
      globalThis.fetch = original;
    }
  },
);

Deno.test(
  "unpaid status and revoked entitlements never return a download; paid access can refresh a signed URL",
  async () => {
    setup();
    const original = fetch;
    let completed = false,
      active = false,
      signing = 0;
    const attempt = crypto.randomUUID(),
      purchase = crypto.randomUUID();
    globalThis.fetch = (input) => {
      const url = String(input);
      if (url.includes("/checkout_attempts"))
        return Promise.resolve(
          json({
            id: attempt,
            payment_mode: "test",
            stripe_account_id: "acct_1UU6trFaxpknY0U7",
            stripe_session_id: "cs_test_mock",
            fan_id: "fan",
            status: completed ? "completed" : "pending_payment",
            purpose: "vault_unlock",
            item_slug: "accion-wallpaper",
            amount_minor: 500,
            currency: "usd",
          }),
        );
      if (url.includes("/purchases")) {
        const params = new URL(url).searchParams;
        if (params.has("id")) {
          assert(params.get("select")?.includes("checkout_attempts!inner"));
          assert(params.get("checkout_attempts.payment_mode") === "eq.test");
          assert(
            params.get("checkout_attempts.stripe_account_id") ===
              "eq.acct_1UU6trFaxpknY0U7",
          );
          assert(params.get("purpose") === "eq.vault_unlock");
          assert(params.get("status") === "in.(paid,partially_refunded)");
        }
        return Promise.resolve(
          json({
            id: purchase,
            fan_id: "fan",
            status: "paid",
            vault_item_slug: "accion-wallpaper",
          }),
        );
      }
      if (url.includes("/vault_unlocks"))
        return Promise.resolve(json(active ? { id: "unlock" } : null));
      if (url.includes("/storage/")) {
        signing++;
        return Promise.resolve(json({ signedURL: "/object/sign/mock" }));
      }
      return Promise.resolve(json(null));
    };
    try {
      const statusToken = await token("status", attempt, 300);
      assert(!(await checkoutStatus(req, { token: statusToken })).accessToken);
      await denied(() => redeemVault(req, { token: statusToken }));
      completed = true;
      Deno.env.set("ACCION_TEST_CHECKOUT", "false");
      Deno.env.delete("STRIPE_SECRET_KEY");
      const paid = await checkoutStatus(req, { token: statusToken });
      assert(paid.accessToken);
      await denied(() => redeemVault(req, { token: paid.accessToken }));
      assert(signing === 0);
      active = true;
      assert(
        (await redeemVault(req, { token: paid.accessToken })).links.length ===
          1,
      );
      assert(Number(signing) === 1);
    } finally {
      globalThis.fetch = original;
    }
  },
);

Deno.test(
  "recovery selects only this fan's completed purchases for the configured merchant",
  async () => {
    setup();
    const original = fetch;
    let reads = 0;
    globalThis.fetch = (input) => {
      const params = new URL(String(input)).searchParams;
      assert(params.get("fan_id") === "eq.fan");
      assert(params.get("checkout_attempts.status") === "eq.completed");
      assert(params.get("checkout_attempts.payment_mode") === "eq.test");
      assert(
        params.get("checkout_attempts.stripe_account_id") ===
          "eq.acct_1UU6trFaxpknY0U7",
      );
      assert(params.get("select")?.includes("checkout_attempts!inner"));
      reads++;
      return Promise.resolve(json([]));
    };
    try {
      const job = { kind: "recovery", fan_id: "fan" } as EmailJob;
      assert((await emailStore().purchases(job)).length === 0);
      Deno.env.set("SUPABASE_URL", "https://ylpioamwlgunckivzwof.supabase.co");
      await denied(() => emailStore().purchases(job));
      assert(reads === 1);
    } finally {
      globalThis.fetch = original;
      setup();
    }
  },
);

function guestPaymentFixture(live = false) {
  const id = crypto.randomUUID();
  const sessionId = `cs_${live ? "live" : "test"}_mock`;
  const metadata = {
    artist_id: "jona-ferreira",
    attempt_id: id,
    purpose: "tip",
  };
  const intent = {
    id: "pi_guest",
    livemode: live,
    amount: 500,
    amount_received: 500,
    currency: "usd",
    status: "succeeded",
    metadata,
  };
  return {
    attempt: {
      id,
      stripe_session_id: sessionId,
      amount_minor: 500,
      currency: "usd",
      fan_id: null,
      item_slug: null,
      purpose: "tip",
      payment_mode: live ? "live" : "test",
      stripe_account_id: "acct_1UU6trFaxpknY0U7",
    },
    session: {
      id: sessionId,
      client_reference_id: id,
      amount_total: 500,
      currency: "usd",
      livemode: live,
      mode: "payment",
      status: "complete",
      payment_status: "paid",
      payment_intent: intent,
      metadata,
    },
    intent,
  };
}

Deno.test(
  "verified guest webhook uses canonical payment, amount, intent and attempt mode",
  async () => {
    setup();
    const original = fetch;
    const { attempt, session } = guestPaymentFixture(true);
    Deno.env.set("STRIPE_PAYMENT_MODE", "live");
    Deno.env.set("STRIPE_ACCOUNT_ID", "acct_1UU9EdFU4mYiUHZF");
    Deno.env.set("PUBLIC_SITE_URL", "https://jonaferreira.com");
    Deno.env.set("SUPABASE_URL", "https://ylpioamwlgunckivzwof.supabase.co");
    Deno.env.set(
      "DENO_DEPLOYMENT_ID",
      "ylpioamwlgunckivzwof_" + crypto.randomUUID() + "_1",
    );
    attempt.stripe_account_id = "acct_1UU9EdFU4mYiUHZF";
    Deno.env.set("STRIPE_SECRET_KEY", "sk_live_fixture");
    Deno.env.set("SUPPORT_ENABLED", "false"); // Previously issued sessions are still processed.
    const fulfilled = new Set<string>();
    let writes = 0;
    globalThis.fetch = (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === "/v1/account")
        return Promise.resolve(json({ id: "acct_1UU9EdFU4mYiUHZF" }));
      if (url.pathname.includes("/v1/checkout/sessions/"))
        return Promise.resolve(json(session));
      if (url.pathname === "/rest/v1/checkout_attempts") {
        if (init?.method === "PATCH") {
          writes++;
          assert(JSON.parse(String(init?.body)).status === "failed");
          return Promise.resolve(json(null));
        }
        return Promise.resolve(json(attempt));
      }
      if (url.pathname === "/rest/v1/rpc/fulfill_checkout") {
        const row = JSON.parse(String(init?.body));
        assert(
          row.p_amount === 500 &&
            row.p_session === session.id &&
            row.p_intent === "pi_guest" &&
            row.p_attempt === attempt.id,
        );
        fulfilled.add(row.p_event);
        return Promise.resolve(json("purchase"));
      }
      throw new Error(`unexpected test route ${url.pathname}`);
    };
    const send = async (type: string) =>
      stripeWebhook(
        await webhookRequest({
          id: `evt_${type}`,
          type,
          livemode: true,
          data: {
            object: {
              id: session.id,
              payment_status: "paid",
              metadata: session.metadata,
            },
          },
        }),
      );
    try {
      Deno.env.set("SUPABASE_URL", "http://localhost:54321");
      assert(
        (await send("checkout.session.completed")).status === 503 &&
          !fulfilled.size,
      );
      Deno.env.set("SUPABASE_URL", "https://ylpioamwlgunckivzwof.supabase.co");
      session.payment_status = "unpaid";
      assert(
        (await send("checkout.session.completed")).status === 200 &&
          fulfilled.size === 0,
      );
      assert(
        (await send("checkout.session.async_payment_failed")).status === 200 &&
          writes === 1 &&
          fulfilled.size === 0,
      );
      session.payment_status = "paid";
      for (const change of [
        { target: session, key: "livemode", value: false },
        { target: session, key: "amount_total", value: 999 },
        { target: session, key: "currency", value: "eur" },
        { target: session.metadata, key: "purpose", value: "vault_unlock" },
        { target: session.payment_intent, key: "amount_received", value: 499 },
        { target: attempt, key: "payment_mode", value: "test" },
        { target: attempt, key: "stripe_account_id", value: "acct_wrong" },
        { target: attempt, key: "stripe_session_id", value: "cs_live_other" },
      ]) {
        const target = change.target as Record<string, unknown>;
        const original = target[change.key];
        target[change.key] = change.value;
        assert(
          (await send("checkout.session.async_payment_succeeded")).status ===
            503 && fulfilled.size === 0,
        );
        target[change.key] = original;
      }
      assert(
        (await send("checkout.session.async_payment_succeeded")).status === 200,
      );
      assert(
        (await send("checkout.session.async_payment_succeeded")).status === 200,
      );
      assert(Number(fulfilled.size) === 1);
    } finally {
      globalThis.fetch = original;
      setup();
    }
  },
);

Deno.test(
  "signed live or missing event modes cannot reach Stripe or financial RPCs",
  async () => {
    setup();
    const original = fetch;
    let requests = 0;
    globalThis.fetch = () => {
      requests++;
      throw new Error("network forbidden");
    };
    try {
      for (const livemode of [true, undefined]) {
        const response = await stripeWebhook(
          await webhookRequest({
            id: "evt_wrong_mode",
            type: "checkout.session.completed",
            livemode,
            data: {
              object: {
                id: "cs_test_mock",
                metadata: { artist_id: "jona-ferreira" },
              },
            },
          }),
        );
        assert(response.status === 400);
      }
      assert(requests === 0);
    } finally {
      globalThis.fetch = original;
    }
  },
);

Deno.test(
  "guest refund verifies canonical charge, intent and Session before its RPC",
  async () => {
    setup();
    const original = fetch;
    const { attempt, session, intent } = guestPaymentFixture();
    let chargeMode: boolean | undefined = true;
    let refunds = 0;
    let wrongIntent = false;
    globalThis.fetch = (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === "/v1/account")
        return Promise.resolve(json({ id: "acct_1UU6trFaxpknY0U7" }));
      if (url.pathname.startsWith("/v1/charges/"))
        return Promise.resolve(
          json({
            livemode: chargeMode,
            payment_intent: wrongIntent
              ? { ...intent, id: "pi_other" }
              : intent,
            amount: 500,
            amount_refunded: 500,
            currency: "usd",
            refunded: true,
          }),
        );
      if (url.pathname.startsWith("/v1/checkout/sessions/"))
        return Promise.resolve(json(session));
      if (url.pathname === "/rest/v1/checkout_attempts")
        return Promise.resolve(json(attempt));
      if (url.pathname === "/rest/v1/rpc/refund_purchase") {
        const body = JSON.parse(String(init?.body));
        assert(body.p_intent === "pi_guest" && body.p_full === true);
        refunds++;
        return Promise.resolve(json(null));
      }
      throw new Error(`unexpected test route ${url.pathname}`);
    };
    const send = async () =>
      stripeWebhook(
        await webhookRequest({
          id: "evt_guest_refund",
          type: "charge.refunded",
          livemode: false,
          data: { object: { id: "ch_guest" } },
        }),
      );
    try {
      assert((await send()).status === 503);
      chargeMode = undefined;
      assert((await send()).status === 503);
      chargeMode = false;
      intent.livemode = true;
      assert((await send()).status === 503);
      intent.livemode = false;
      wrongIntent = true;
      assert((await send()).status === 503 && refunds === 0);
      wrongIntent = false;
      assert((await send()).status === 200 && Number(refunds) === 1);
    } finally {
      globalThis.fetch = original;
    }
  },
);

function exerciseMusic(live: boolean) {
  return async () => {
    setup();
    const original = fetch;
    const { session, attempt, intent } = guestPaymentFixture(live);
    const previous = liveApprovals.cafe;
    const jobId = crypto.randomUUID();
    let claims = 0;
    const site = live ? "https://jonaferreira.com" : "http://localhost:5173";
    const req = new Request(site, { headers: { origin: site } });
    if (live) {
      attempt.stripe_account_id = "acct_1UU9EdFU4mYiUHZF";
      Deno.env.set("STRIPE_PAYMENT_MODE", "live");
      Deno.env.set("STRIPE_ACCOUNT_ID", attempt.stripe_account_id);
      Deno.env.set("STRIPE_SECRET_KEY", "sk_live_fixture");
      Deno.env.set("PUBLIC_SITE_URL", site);
      Deno.env.set("SUPABASE_URL", "https://ylpioamwlgunckivzwof.supabase.co");
      Deno.env.set(
        "DENO_DEPLOYMENT_ID",
        "ylpioamwlgunckivzwof_" + crypto.randomUUID() + "_1",
      );
      Deno.env.set("EMAIL_DELIVERY_ENABLED", "true");
      Deno.env.set("EMAIL_PROVIDER_API_KEY", "re_mock");
      Deno.env.set("EMAIL_FROM_ADDRESS", "music@jonaferreira.com");
      Deno.env.set("SUPPORT_EMAIL", "support@example.com");
      delete liveApprovals.cafe;
    }
    const amount = live ? 100 : 125050;
    session.amount_total =
      intent.amount =
      intent.amount_received =
      attempt.amount_minor =
        amount;
    const fan = crypto.randomUUID(),
      purchase = crypto.randomUUID();
    const body = {
      purpose: "music_download",
      releaseId: "cafe",
      itemSlug: "music-cafe",
      currency: "usd",
      amountMinor: amount,
      locale: "es",
      email: "buyer@example.test",
      requestId: attempt.id,
      retryToken: crypto.randomUUID(),
    };
    const metadata = {
      ...session.metadata,
      purpose: body.purpose,
      item_slug: body.itemSlug,
      release_id: body.releaseId,
    };
    Object.assign(session, {
      metadata: { ...metadata, fan_id: fan },
      url: "https://checkout.stripe.com/test",
    });
    Object.assign(intent, { metadata });
    const row: Record<string, unknown> = {
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 3600000).toISOString(),
      status: "draft",
      checkout_url: null,
    };
    let available = false,
      created = 0,
      fulfilled = false,
      signed = 0;
    const merchant = attempt.stripe_account_id;
    const previousBytes = wavMasterBytes.cafe;
    if (live) wavMasterBytes.cafe = 2048;
    else delete wavMasterBytes.cafe;
    const path = live ? "music/music-cafe.wav" : "music/music-cafe.mp3";
    const mime = live ? "audio/wav" : "audio/mpeg";
    const file = {
      name: path,
      bucket_id: "vault-private",
      size: 2048,
      content_type: mime,
    };
    let isPublic = false;
    let purchaseStatus = "paid";
    Deno.env.set("PRIVATE_FILE_PATHS", JSON.stringify({ "music-cafe": path }));
    Deno.env.set("RATE_LIMIT_SALT", "fixture");
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      const params = url.searchParams;
      switch (url.pathname) {
        case "/storage/v1/bucket/vault-private":
          return json({ public: isPublic });
        case "/storage/v1/object/info/vault-private/" + path:
          return json({ ...file, size: available ? file.size : 0 });
        case "/storage/v1/object/sign/vault-private/" + path:
          assert(fulfilled && JSON.parse(String(init?.body)).expiresIn === 300);
          signed++;
          return json({ signedURL: "/object/sign/fixture" });
        case "/v1/account":
          return json({ id: merchant });
        case "/rest/v1/rpc/check_rate":
          return json(true);
        case "/rest/v1/fans":
          return json({ id: fan });
        case "/rest/v1/checkout_attempts":
          if (init?.method === "POST" && !row.id)
            Object.assign(row, JSON.parse(String(init.body)));
          if (init?.method === "PATCH")
            Object.assign(row, JSON.parse(String(init.body)));
          return json(row);
        case "/rest/v1/fan_events":
          return json(null);
        case "/v1/checkout/sessions": {
          const fields = new URLSearchParams(String(init?.body));
          assert(
            fields.get("metadata[release_id]") === "cafe" &&
              fields.get("payment_intent_data[metadata][item_slug]") ===
                "music-cafe",
          );
          assert(
            fields.get("locale") === "es" &&
              fields.get("customer_email") === body.email,
          );
          assert(
            new Headers(init?.headers).get("Idempotency-Key") ===
              "checkout:" + body.requestId,
          );
          assert(
            fields.get("line_items[0][price_data][unit_amount]") ===
              String(amount),
          );
          assert(
            fields
              .get("success_url")
              ?.startsWith(site + "/?checkout=return#status="),
          );
          assert(
            fields
              .get("cancel_url")
              ?.startsWith(site + "/?checkout=cancel#status="),
          );
          created++;
          return json(session);
        }
        case "/v1/checkout/sessions/" + session.id:
          return json(session);
        case "/rest/v1/rpc/fulfill_checkout":
          assert(JSON.parse(String(init?.body)).p_attempt === attempt.id);
          fulfilled = true;
          row.status = "completed";
          return json(purchase);
        case "/rest/v1/purchases":
          if (params.has("id")) {
            assert(
              params.get("id") === "eq." + purchase &&
                params.get("purpose") === "eq.music_download" &&
                params.get("checkout_attempts.status") === "eq.completed" &&
                params.get("status") === "in.(paid,partially_refunded)",
            );
            assert(
              params.get("checkout_attempts.stripe_account_id") ===
                "eq." + merchant &&
                params.get("checkout_attempts.payment_mode") ===
                  (live ? "eq.live" : "eq.test"),
            );
            if (purchaseStatus === "refunded") return json(null);
          }
          return json({
            id: purchase,
            status: purchaseStatus,
            fan_id: fan,
            purpose: body.purpose,
            vault_item_slug: body.itemSlug,
            amount_minor: amount,
            currency: "usd",
          });
        case "/rest/v1/delivery_jobs":
          if (params.get("select") === "id") {
            assert(
              live &&
                fulfilled &&
                params.get("dedupe_key") === "eq.purchase:" + purchase,
            );
            assert(
              params.get("attempts") === "eq.0" &&
                params.get("fan_id") === "eq." + fan,
            );
            return json({ id: jobId });
          }
          if (
            params.get("select") === "kind" &&
            params.get("id") === "eq." + jobId
          )
            return json({ kind: "purchase" });
          return json(null);
        case "/rest/v1/rpc/claim_email_jobs":
          assert(JSON.parse(String(init?.body)).p_job === jobId);
          claims++;
          return json([]);
        default:
          throw new Error("unexpected request");
      }
    };
    const send = async () =>
      stripeWebhook(
        await webhookRequest({
          id: "evt_music",
          type: "checkout.session.completed",
          livemode: live,
          data: { object: session },
        }),
      );
    try {
      await denied(() => createCheckout(req, body));
      Deno.env.set("COMMERCE_ENABLED", "true");
      await denied(() => createCheckout(req, body));
      if (live) {
        available = true;
        await denied(() => createCheckout(req, body));
        liveApprovals.cafe = {
          available: true,
          rightsApproved: true,
          audioReady: false,
        };
        await denied(() => createCheckout(req, body));
        liveApprovals.cafe.audioReady = true;
        available = false;
        await denied(() => createCheckout(req, body));
      }
      available = true;
      isPublic = true;
      await denied(() => createCheckout(req, body), "content_unavailable");
      isPublic = false;
      file.content_type = live ? "audio/mpeg" : "audio/wav";
      await denied(() => createCheckout(req, body), "content_unavailable");
      file.content_type = mime;
      for (const change of [
        { format: "WAV" },
        { amountMinor: 99 },
        { amountMinor: 100000000 },
        { amountMinor: 500.1 },
        { currency: "eur" },
        { itemSlug: "music-sayyouluvme" },
        { releaseId: "shorty" },
        { operatorTestToken: "x" },
      ])
        await denied(() => createCheckout(req, { ...body, ...change }));
      assert(!row.id);
      const result = await createCheckout(req, body);
      assert(
        (await createCheckout(req, body)).url === result.url && created === 1,
      );
      await denied(() =>
        createCheckout(req, { ...body, retryToken: crypto.randomUUID() }),
      );
      assert(
        row.analytics_consent === false && row.transaction_locale === "es",
      );
      const status = () => checkoutStatus(req, { token: result.statusToken });
      Deno.env.set("COMMERCE_ENABLED", "false");
      delete liveApprovals.cafe;
      session.payment_status = "unpaid";
      assert(
        (await send()).status === 200 &&
          !fulfilled &&
          !(await status()).accessToken,
      );
      session.payment_status = "paid";
      metadata.release_id = "sayyouluvme";
      assert((await send()).status === 503 && !fulfilled);
      metadata.release_id = "cafe";
      row.stripe_account_id = "acct_wrong";
      assert((await send()).status === 503 && !fulfilled);
      row.stripe_account_id = merchant;
      available = false;
      assert(
        (await send()).status === 200 &&
          fulfilled &&
          !(await status()).accessToken,
      );
      available = true;
      assert(claims === (live ? 1 : 0));
      const paid = await status();
      assert(paid.accessToken && !paid.eventId);
      const token = paid.accessToken;
      for (const invalid of [
        "invalid",
        result.statusToken,
        await grant({ scope: "access", sub: "music:" + purchase, exp: 1 }),
        await grant({
          scope: "access",
          sub: "music:" + purchase,
          artist: "other",
        }),
      ])
        await denied(
          () => redeemVault(req, { token: invalid }),
          "unauthorized",
        );
      await denied(() =>
        redeemVault(req, { token, itemSlug: "music-sayyouluvme" }),
      );
      if (live) {
        Deno.env.set("PRIVATE_FILE_PATHS", "{}");
        await denied(
          () => redeemVault(req, { token }),
          "content_not_configured",
        );
        for (const wrong of [
          "music/music-shorty.wav",
          "music/music-cafe.mp3",
          "../music/music-cafe.wav",
        ]) {
          Deno.env.set(
            "PRIVATE_FILE_PATHS",
            JSON.stringify({ "music-cafe": wrong }),
          );
          await denied(
            () => redeemVault(req, { token }),
            "content_unavailable",
          );
        }
        Deno.env.set(
          "PRIVATE_FILE_PATHS",
          JSON.stringify({ "music-cafe": path }),
        );
        file.size--;
        await denied(() => redeemVault(req, { token }), "content_unavailable");
        file.size++;
        file.name = "music/music-shorty.wav";
        await denied(() => redeemVault(req, { token }), "content_unavailable");
        file.name = path;
        file.bucket_id = "public";
        await denied(() => redeemVault(req, { token }), "content_unavailable");
        file.bucket_id = "vault-private";
      }
      assert(
        (await redeemVault(req, { token })).links[0].title === "Café" &&
          signed === 1,
      );
      purchaseStatus = "partially_refunded";
      await redeemVault(req, { token });
      purchaseStatus = "refunded";
      await denied(() => redeemVault(req, { token }), "unauthorized");
      assert(!(await status()).accessToken && Number(signed) === 2);
    } finally {
      globalThis.fetch = original;
      setup();
      Deno.env.delete("RATE_LIMIT_SALT");
      if (previous) liveApprovals.cafe = previous;
      else delete liveApprovals.cafe;
      if (previousBytes === undefined) delete wavMasterBytes.cafe;
      else wavMasterBytes.cafe = previousBytes;
      if (live)
        for (const key of [
          "EMAIL_DELIVERY_ENABLED",
          "EMAIL_PROVIDER_API_KEY",
          "EMAIL_FROM_ADDRESS",
          "SUPPORT_EMAIL",
        ])
          Deno.env.delete(key);
    }
  };
}
Deno.test(
  "music checkout binds the retry, canonical payment and private download to one song",
  exerciseMusic(false),
);
Deno.test(
  "WAV requires separate admission and keeps paid fulfillment after closure",
  exerciseMusic(true),
);
