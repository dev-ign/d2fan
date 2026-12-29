import {
  eligibleOffer,
  musicItem,
  musicRange,
  releaseOffer,
} from "../../shared/release-commerce.ts";
import {
  normalizeEmail,
  boundedAttribution,
  validAmount,
  uuid,
} from "../../shared/validation.ts";
import {
  catalog,
  db,
  env,
  site,
  token,
  verify,
  rpc,
  signedFile,
  musicPath,
  signPrivateObject,
  FileSigningError,
  digest,
  enqueue,
  contactLimit,
} from "./platform.ts";
import type {
  CheckoutStatus,
  EmailDeliveryStatus,
  RecoveryResponse,
  RewardDownload,
} from "../../shared/contracts.ts";
import { wallpaperPackId } from "../../shared/contracts.ts";
import {
  trafficGroups,
  landingPageEventTypes,
  landingPagePlatforms,
  sanitizeLandingPageAttribution,
} from "../../shared/landing-pages.ts";
import { signWallpaperPack } from "./rewards.ts";
import { authorizePaymentTest, testItemSlug } from "./payment-test.ts";
import { captureEmailConfigured, plainEmail } from "./email-policy.ts";
import {
  attemptModeMatches,
  checkoutSessionIdMatches,
  checkoutUrl,
  paymentConfiguration,
  paymentContext,
  scopedPurchases,
  stripe,
  stripeModeMatches,
  verifyStripeAccount,
} from "./payments.ts";
import { websiteContext, streamConversion } from "./meta-context.ts";

function captureTouch(input: unknown) {
  const touch = boundedAttribution(input);
  const campaigns: Record<string, string> = catalog.releaseCampaigns;
  if (!Object.hasOwn(campaigns, touch.release)) delete touch.release;
  const landing = touch.landing_path?.slice("/music/".length);
  if (touch.landing_path !== "/" && !Object.hasOwn(campaigns, landing))
    delete touch.landing_path;
  // A later untagged release can differ from the original tagged landing.
  if (
    !landing ||
    !Object.hasOwn(campaigns, landing) ||
    touch.campaign_id !== campaigns[landing]
  )
    delete touch.campaign_id;
  return touch;
}

export async function captureFan(req: Request, b: Record<string, unknown>) {
  const email = normalizeEmail(b.email);
  const pack = b.rewardId === wallpaperPackId;
  if (
    !uuid(b.requestId) ||
    !["en", "es"].includes(String(b.language)) ||
    !["stay_close", "support_modal"].includes(String(b.source)) ||
    typeof b.emailMarketing !== "boolean" ||
    typeof b.analyticsConsent !== "boolean" ||
    (b.rewardId !== undefined && (!pack || b.source !== "stay_close"))
  )
    throw new Error("invalid_request");
  // PostgreSQL renders UUIDs in lowercase in the outbox and email keys.
  const requestId = b.requestId.toLowerCase();
  await contactLimit(email, "capture");
  const first = captureTouch(b.firstTouch),
    last = captureTouch(b.lastTouch);
  const fingerprint = await digest(
    JSON.stringify([
      email,
      b.language,
      b.source,
      b.emailMarketing,
      first,
      last,
    ]),
  );
  const fan = await rpc<string>(
    b.analyticsConsent
      ? "capture_measured_fan"
      : pack
        ? "capture_fan_with_reward"
        : "capture_fan",
    {
      p_artist: catalog.artistId,
      p_request: requestId,
      p_email: email,
      p_language: b.language,
      ...(b.analyticsConsent
        ? {
            p_source: b.source,
            p_reward_id: pack ? wallpaperPackId : null,
            p_meta_context: websiteContext(req, b.eventRelease),
          }
        : pack
          ? { p_reward_id: wallpaperPackId }
          : { p_source: b.source }),
      p_first: first,
      p_last: last,
      p_opt_in: b.emailMarketing,
      p_fingerprint: fingerprint,
    },
  );
  let magnetUrl: string | undefined;
  let wallpaperLinks: RewardDownload[] | undefined;
  if (b.source === "stay_close") {
    try {
      if (pack) wallpaperLinks = await signWallpaperPack();
      else magnetUrl = await signedFile("lead-magnet");
    } catch (error) {
      // Only fixed categories reach logs; capture remains successful. Never log
      // the exception itself: provider messages can contain paths or secrets.
      console.error(
        JSON.stringify({
          event: "free_reward_signing_failed",
          category:
            error instanceof FileSigningError
              ? error.category
              : "storage_api_failure",
        }),
      );
    }
  }
  let delivery: EmailDeliveryStatus = "unknown";
  try {
    // The capture RPC has validated this request's fingerprint and canonical fan.
    // Read only this request's job, never the fan's other messaging history.
    const { data: job, error } = await db()
      .from("delivery_jobs")
      .select(
        "id,attempts,status,provider_id,sent_at,quarantined_at,email_policy_version",
      )
      .eq("artist_id", catalog.artistId)
      .eq("fan_id", fan)
      .eq("kind", "capture")
      .eq("dedupe_key", `capture:${requestId}`)
      .maybeSingle();
    if (!error && job) {
      if (job.quarantined_at) delivery = "quarantined";
      else if (job.status === "sent")
        delivery = job.provider_id && job.sent_at ? "sent" : "unknown";
      else if (job.status === "failed" || job.status === "skipped")
        delivery = job.status;
      else if (["pending", "processing"].includes(job.status)) {
        if (!captureEmailConfigured()) delivery = "disabled";
        else if (job.email_policy_version === 1) {
          delivery = "queued";
          // A signup can dispatch only its own fresh job. Never drain backlog or
          // automatically retry a provider attempt after an ambiguous response.
          if (job.status === "pending" && job.attempts === 0 && uuid(job.id)) {
            delivery = "unknown";
            const response = await fetch(
              `${env("SUPABASE_URL")}/functions/v1/scheduled-messaging`,
              {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${env("SCHEDULER_SECRET")}`,
                },
                body: JSON.stringify({
                  operation: "dispatch_job",
                  jobId: job.id,
                }),
                signal: AbortSignal.timeout(5_000),
              },
            );
            const result = await response.json();
            if (
              response.ok &&
              result.success === true &&
              result.data?.sent === 1
            )
              delivery = "sent";
          }
        }
      }
    }
  } catch {
    // A delivery lookup failure must not undo capture or withhold the free reward.
  }
  return {
    measurementToken: b.analyticsConsent
      ? await token("measurement", fan, 30 * 86400, undefined, requestId)
      : undefined,
    captureToken: await token("capture", fan, 1800, undefined, requestId),
    eventId: `capture:${requestId}`,
    delivery,
    magnetUrl,
    ...(pack && { rewardId: wallpaperPackId, wallpaperLinks }),
  };
}
async function musicBuyer(email: string, locale: string, release: string) {
  await contactLimit(email, "music");
  const fans = db().from("fans");
  // Do not change existing preferences or invoke capture/marketing.
  const { error } = await fans.upsert(
    {
      artist_id: catalog.artistId,
      email_normalized: email,
      preferred_language: locale,
      first_touch_source: "music_download",
      first_touch_release_slug: release,
    },
    { onConflict: "artist_id,email_normalized", ignoreDuplicates: true },
  );
  if (error) throw new Error("database_unavailable");
  const { data, error: lookup } = await db()
    .from("fans")
    .select("id")
    .eq("artist_id", catalog.artistId)
    .eq("email_normalized", email)
    .single();
  if (lookup || !data) throw new Error("database_unavailable");
  return data.id as string;
}

export async function createCheckout(req: Request, b: Record<string, unknown>) {
  const music = b.purpose === "music_download";
  const song = music ? musicItem(b.itemSlug) : undefined;
  const guest = b.purpose === "tip";
  const operator = b.operatorTestToken !== undefined;
  if (!uuid(b.requestId) || (!guest && !music && b.purpose !== "vault_unlock"))
    throw new Error("invalid_request");
  if (
    guest
      ? Deno.env.get("SUPPORT_ENABLED") !== "true"
      : (music || !operator) && Deno.env.get("COMMERCE_ENABLED") !== "true"
  )
    throw new Error("commerce_disabled");
  const config = paymentConfiguration(req);
  if (!guest && !music && config.mode !== "test")
    throw new Error("commerce_disabled");

  let guestHash: string | null = null;
  let fanId: string | null = null;
  let retryHash: string | undefined;
  let buyer: string | undefined;
  if (music) {
    const offer = song && releaseOffer(song.releaseId, config.mode);
    if (
      !offer ||
      !song ||
      typeof b.releaseId !== "string" ||
      !Object.hasOwn(catalog.releaseCampaigns, b.releaseId) ||
      !eligibleOffer(b.releaseId, offer) ||
      b.currency !== offer.currency
    )
      throw new Error("unavailable_item");
    if (
      !uuid(b.retryToken) ||
      b.retryToken === b.requestId ||
      (b.locale !== "en" && b.locale !== "es") ||
      Object.keys(b).some(
        (key) =>
          ![
            "requestId",
            "retryToken",
            "purpose",
            "releaseId",
            "itemSlug",
            "currency",
            "amountMinor",
            "email",
            "locale",
          ].includes(key),
      )
    )
      throw new Error("invalid_request");
    if (
      typeof b.amountMinor !== "number" ||
      !(
        offer.presets.includes(b.amountMinor) ||
        (offer.custom &&
          validAmount(
            b.amountMinor,
            offer.custom.minMinor,
            offer.custom.maxMinor,
          ))
      )
    )
      throw new Error("invalid_amount");
    if (
      config.mode === "live" &&
      (!captureEmailConfigured() ||
        !Deno.env.get("STRIPE_WEBHOOK_SECRET")?.startsWith("whsec_"))
    )
      throw new Error("payment_configuration");
    retryHash = await digest(b.retryToken);
    buyer = plainEmail(b.email);
    await musicPath(song.itemId);
  } else if (guest) {
    if (
      !uuid(b.guestToken) ||
      b.guestToken === b.requestId ||
      Object.keys(b).some(
        (key) =>
          !["requestId", "purpose", "guestToken", "amountMinor"].includes(key),
      )
    )
      throw new Error("invalid_request");
    guestHash = await digest(b.guestToken);
  } else {
    if (typeof b.analyticsConsent !== "boolean" || b.guestToken !== undefined)
      throw new Error("invalid_request");
    fanId = (await verify(b.captureToken, "capture")).sub;
    if (operator) await authorizePaymentTest(req, b.operatorTestToken);
  }

  const item =
    guest || music
      ? undefined
      : catalog.vault.find((v) => v.slug === b.itemSlug);
  if (
    !guest &&
    !music &&
    (!item ||
      (operator
        ? item.slug !== testItemSlug
        : item.availability !== "available"))
  )
    throw new Error("unavailable_item");
  const amount = guest || music ? b.amountMinor : item?.priceMinor;
  const bounds = music ? musicRange : catalog.support;
  if (!validAmount(amount, bounds.minMinor, bounds.maxMinor))
    throw new Error("invalid_amount");

  const origin = new URL(site());
  if (
    origin.protocol !== "https:" &&
    !(config.mode === "test" && origin.origin === "http://localhost:5173")
  )
    throw new Error("payment_configuration");
  const payments = stripe(config);
  await verifyStripeAccount(payments, config);
  if (item) await signedFile(item.slug);
  if (song && buyer)
    fanId = await musicBuyer(buyer, String(b.locale), song.releaseId);

  const measured =
    config.mode === "live" && !guest && b.analyticsConsent === true;
  const client = db();
  const itemSlug = song?.itemId ?? item?.slug ?? null;
  const { error: insertError } = await client.from("checkout_attempts").upsert(
    {
      id: b.requestId,
      artist_id: catalog.artistId,
      fan_id: fanId,
      purpose: b.purpose,
      item_slug: itemSlug,
      amount_minor: amount,
      currency: catalog.currency,
      analytics_consent: measured,
      ...(measured && {
        meta_context: websiteContext(req, b.eventRelease),
      }),
      payment_mode: config.mode,
      stripe_account_id: config.accountId,
      guest_token_hash: guestHash,
      ...(music && {
        transaction_locale: b.locale,
        music_retry_hash: retryHash,
      }),
    },
    { onConflict: "id", ignoreDuplicates: true },
  );
  if (insertError) throw new Error("database_unavailable");
  const { data: attempt, error } = await client
    .from("checkout_attempts")
    .select(
      "id,fan_id,purpose,item_slug,amount_minor,transaction_locale,music_retry_hash,analytics_consent,payment_mode,stripe_account_id,guest_token_hash,status,expires_at,created_at,stripe_session_id,checkout_url",
    )
    .eq("id", b.requestId)
    .eq("artist_id", catalog.artistId)
    .single();
  if (error || !attempt) throw new Error("database_unavailable");
  if (
    (music &&
      (attempt.transaction_locale !== b.locale ||
        attempt.music_retry_hash !== retryHash)) ||
    attempt.fan_id !== fanId ||
    attempt.guest_token_hash !== guestHash ||
    attempt.amount_minor !== amount ||
    attempt.purpose !== b.purpose ||
    attempt.item_slug !== itemSlug ||
    attempt.payment_mode !== config.mode ||
    attempt.stripe_account_id !== config.accountId ||
    !["draft", "pending_payment"].includes(attempt.status) ||
    Date.parse(attempt.expires_at) <= Date.now()
  )
    throw new Error("request_conflict");

  const issued = Math.floor(Date.parse(attempt.created_at) / 1000);
  const statusToken = await token("status", attempt.id, 7 * 86400, issued);
  const eventId = `checkout:${attempt.id}`;
  let url = attempt.checkout_url;
  if (url !== null) {
    if (!checkoutUrl(url) || !attemptModeMatches(attempt, config))
      throw new Error("payment_configuration");
  } else {
    let email = buyer;
    if (fanId && !buyer) {
      const { data: fan, error: fanError } = await client
        .from("fans")
        .select("email_normalized")
        .eq("id", fanId)
        .eq("artist_id", catalog.artistId)
        .single();
      if (fanError || !fan) throw new Error("unauthorized");
      email = fan.email_normalized;
    }
    const metadata = {
      attempt_id: attempt.id,
      artist_id: catalog.artistId,
      purpose: b.purpose as string,
      ...(song && { item_slug: song.itemId, release_id: song.releaseId }),
      ...(operator ? { test_flow: "accion-operator" } : {}),
    };
    const session = await payments.checkout.sessions.create(
      {
        mode: "payment",
        ...(music || (guest && config.mode === "live")
          ? {
              payment_method_types: ["card"],
              adaptive_pricing: { enabled: false },
            }
          : {}),
        ...(guest
          ? { integration_identifier: "jona-d2fan-support-prjxwdha" }
          : {}),
        ...(music ? { locale: b.locale as "en" | "es" } : {}),
        ...(email ? { customer_email: email } : {}),
        client_reference_id: attempt.id,
        line_items: [
          {
            price_data: {
              currency: catalog.currency,
              unit_amount: amount,
              product_data: {
                name: song
                  ? song.title +
                    (b.locale === "es"
                      ? " — Archivo de audio de alta calidad"
                      : " — High-quality audio file")
                  : !item
                    ? "Support Jona Ferreira"
                    : item.slug === testItemSlug
                      ? "Acción — Hi-Res Artwork & Wallpapers"
                      : `Vault: ${item.slug}`,
              },
            },
            quantity: 1,
          },
        ],
        success_url: `${origin.origin}/?checkout=return#status=${encodeURIComponent(statusToken)}`,
        cancel_url: `${origin.origin}/?checkout=cancel#status=${encodeURIComponent(statusToken)}`,
        expires_at: Math.floor(Date.parse(attempt.expires_at) / 1000),
        metadata: {
          ...metadata,
          ...(fanId ? { fan_id: fanId, item_slug: itemSlug ?? "" } : {}),
        },
        payment_intent_data: { metadata },
      },
      { idempotencyKey: eventId },
    );
    if (
      !stripeModeMatches(session, config.mode) ||
      !checkoutSessionIdMatches(session.id, config.mode) ||
      session.mode !== "payment" ||
      session.client_reference_id !== attempt.id ||
      session.amount_total !== amount ||
      session.currency !== catalog.currency ||
      !checkoutUrl(session.url)
    )
      throw new Error("payment_configuration");
    const { data: saved, error: updateError } = await client
      .from("checkout_attempts")
      .update({
        stripe_session_id: session.id,
        checkout_url: session.url,
        status: "pending_payment",
        updated_at: new Date().toISOString(),
      })
      .eq("id", attempt.id)
      .in("status", ["draft", "pending_payment"])
      .select("id")
      .maybeSingle();
    if (updateError) throw new Error("database_unavailable");
    if (!saved) throw new Error("request_conflict");
    url = session.url;
  }

  if (fanId) {
    const { error: eventError } = await client.from("fan_events").upsert(
      {
        artist_id: catalog.artistId,
        fan_id: fanId,
        event_type: "checkout_started",
        event_id: eventId,
        source: song ? "music_download" : "support_modal",
        ...(song && { release_slug: song.releaseId }),
      },
      { onConflict: "event_id", ignoreDuplicates: true },
    );
    if (eventError) throw new Error("database_unavailable");
    if (attempt.analytics_consent && measured)
      await enqueue(fanId, "meta", `meta:checkout:${attempt.id}`, {
        event: "InitiateCheckout",
        eventId,
        amountMinor: amount,
        currency: catalog.currency,
      });
  }
  return { attemptId: attempt.id, statusToken, url, eventId };
}
export async function checkoutStatus(
  req: Request,
  b: Record<string, unknown>,
): Promise<CheckoutStatus> {
  const claims = await verify(b.token, "status");
  const context = paymentContext(req);
  const { data: a, error } = await db()
    .from("checkout_attempts")
    .select("*")
    .eq("id", claims.sub)
    .eq("artist_id", catalog.artistId)
    .single();
  if (
    error ||
    !a ||
    a.payment_mode !== context.mode ||
    a.stripe_account_id !== context.accountId ||
    (!(a.status === "draft" && a.stripe_session_id === null) &&
      !checkoutSessionIdMatches(a.stripe_session_id, context.mode))
  )
    throw new Error("unauthorized");
  let resumeUrl: string | undefined;
  if (
    a.purpose !== "music_download" &&
    a.status === "pending_payment" &&
    checkoutUrl(a.checkout_url)
  ) {
    try {
      const config = paymentConfiguration(req);
      const enabled =
        a.purpose === "tip"
          ? Deno.env.get("SUPPORT_ENABLED") === "true"
          : config.mode === "test" &&
            (Deno.env.get("COMMERCE_ENABLED") === "true" ||
              (Deno.env.get("ACCION_TEST_CHECKOUT") === "true" &&
                site() === "http://localhost:5173"));
      if (enabled) resumeUrl = a.checkout_url;
    } catch {
      // Financial status remains readable after checkout admission is withdrawn.
    }
  }
  const result: CheckoutStatus = {
    status: a.status,
    checkoutUrl: resumeUrl,
    amountMinor: a.amount_minor,
    currency: a.currency,
    purpose: a.purpose,
    itemSlug: a.item_slug ?? undefined,
    delivery:
      a.fan_id !== null && captureEmailConfigured() ? "unknown" : "disabled",
  };
  if (a.status === "completed") {
    const { data: p, error: pError } = await db()
      .from("purchases")
      .select("id,status,purpose,vault_item_slug,fan_id,amount_minor,currency")
      .eq("artist_id", catalog.artistId)
      .eq("stripe_checkout_session_id", a.stripe_session_id)
      .eq("checkout_attempt_id", a.id)
      .single();
    if (pError || !p) throw new Error("database_unavailable");
    result.status = p.status === "refunded" ? "refunded" : "completed";
    if (a.purpose === "music_download") {
      if (
        !a.fan_id ||
        p.fan_id !== a.fan_id ||
        p.purpose !== a.purpose ||
        p.amount_minor !== a.amount_minor ||
        p.currency !== a.currency ||
        p.vault_item_slug !== a.item_slug ||
        !musicItem(a.item_slug)
      )
        throw new Error("unauthorized");
      if (["paid", "partially_refunded"].includes(p.status)) {
        try {
          await musicPath(a.item_slug);
          result.accessToken = await token("access", "music:" + p.id, 900);
        } catch {
          // Preserve confirmed payment and allow retry when storage recovers.
        }
      }
    } else result.eventId = `purchase:${p.id}`;
    if (a.fan_id === null) return result;
    if (p.status !== "refunded" && a.purpose === "vault_unlock")
      result.accessToken = await token("access", p.id, 900);
    const { data: job, error: jobError } = await db()
      .from("delivery_jobs")
      .select("status,provider_id,sent_at,quarantined_at,email_policy_version")
      .eq("dedupe_key", `purchase:${p.id}`)
      .maybeSingle();
    if (jobError) result.delivery = "unknown";
    else if (job?.quarantined_at) result.delivery = "quarantined";
    else if (job?.status === "sent")
      result.delivery = job.provider_id && job.sent_at ? "sent" : "unknown";
    else if (job?.status === "failed" || job?.status === "skipped")
      result.delivery = job.status;
    else if (!captureEmailConfigured()) result.delivery = "disabled";
    else if (
      job?.email_policy_version === 1 &&
      ["pending", "processing"].includes(job.status)
    )
      result.delivery = "queued";
    else result.delivery = "unknown";
  }
  return result;
}
export async function redeemVault(req: Request, b: Record<string, unknown>) {
  const claims = await verify(b.token, "access");
  const context = paymentContext(req);
  const music = claims.sub.startsWith("music:");
  const id = music ? claims.sub.slice(6) : claims.sub;
  if (music && !uuid(id)) throw new Error("unauthorized");
  const { data: p, error } = await scopedPurchases(context)
    .eq("id", id)
    .eq("purpose", music ? "music_download" : "vault_unlock")
    .single();
  if (error || !p || !p.fan_id || !p.vault_item_slug)
    throw new Error("unauthorized");
  if (music) {
    const song = musicItem(p.vault_item_slug);
    if (!song || Object.keys(b).some((k) => k !== "token"))
      throw new Error("unauthorized");
    const path = await musicPath(song.itemId);
    return {
      links: [{ title: song.title, url: await signPrivateObject(path) }],
    };
  }

  const { data: u } = await db()
    .from("vault_unlocks")
    .select("id")
    .eq("artist_id", catalog.artistId)
    .eq("fan_id", p.fan_id)
    .eq("item_slug", p.vault_item_slug)
    .eq("status", "active")
    .maybeSingle();
  if (!u) throw new Error("unauthorized");
  return {
    links: [
      {
        title:
          p.vault_item_slug === testItemSlug
            ? "Acción package"
            : p.vault_item_slug,
        url: await signedFile(p.vault_item_slug),
      },
    ],
  };
}
export async function recoverAccess(
  req: Request,
  b: Record<string, unknown>,
): Promise<RecoveryResponse> {
  const email = normalizeEmail(b.email);
  // Return the same availability for every address; do not build a disabled backlog.
  if (!captureEmailConfigured())
    return {
      delivery: "disabled",
      message:
        "Email recovery is currently disabled. Existing download links still work.",
    };
  paymentContext(req);
  await contactLimit(email, "recovery");
  const { data: fan, error } = await db()
    .from("fans")
    .select("id")
    .eq("artist_id", catalog.artistId)
    .eq("email_normalized", email)
    .maybeSingle();
  if (error) throw new Error("database_unavailable");
  if (fan) {
    // Ignore duplicates without recovering an older job ID or retrying a send.
    const { data: job, error: insertError } = await db()
      .from("delivery_jobs")
      .upsert(
        {
          artist_id: catalog.artistId,
          fan_id: fan.id,
          kind: "recovery",
          dedupe_key: `recovery:${fan.id}:${Math.floor(Date.now() / 300000)}`,
          payload: {},
        },
        { onConflict: "dedupe_key", ignoreDuplicates: true },
      )
      .select("id")
      .maybeSingle();
    if (insertError) throw new Error("database_unavailable");
    if (uuid(job?.id)) {
      const dispatch = async () => {
        try {
          const response = await fetch(
            `${env("SUPABASE_URL")}/functions/v1/scheduled-messaging`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${env("SCHEDULER_SECRET")}`,
              },
              body: JSON.stringify({
                operation: "dispatch_job",
                jobId: job.id,
              }),
              signal: AbortSignal.timeout(10_000),
            },
          );
          if (!response.ok || !(await response.json()).success) {
            throw new Error("dispatch_failed");
          }
        } catch {
          console.error("recovery_dispatch_unavailable");
        }
      };
      // Keep provider timing and eligibility out of the public response.
      const runtime = (
        globalThis as typeof globalThis & {
          EdgeRuntime?: { waitUntil(task: Promise<void>): void };
        }
      ).EdgeRuntime;
      if (runtime) runtime.waitUntil(dispatch());
      else await dispatch();
    }
  }
  return {
    delivery: "requested",
    message:
      "If that email has eligible purchases, the recovery request is saved. Email delivery has not been confirmed.",
  };
}
export async function manageConsent(_req: Request, b: Record<string, unknown>) {
  if (!["confirm", "unsubscribe"].includes(String(b.action)))
    throw new Error("invalid_request");
  const claims = await verify(
    b.token,
    b.action === "confirm" ? "confirm" : "unsubscribe",
  );
  if (b.action === "unsubscribe") {
    // This signature works before and after the atomic-consent migration. The
    // compatibility function delegates to the same locked revocation operation.
    await rpc<void>("update_email_consent", {
      p_artist: catalog.artistId,
      p_fan: claims.sub,
      p_status: "revoked",
    });
  } else {
    if (!uuid(claims.actionId)) throw new Error("unauthorized");
    const updated = await rpc<boolean>("update_email_consent", {
      p_artist: catalog.artistId,
      p_fan: claims.sub,
      p_status: "granted",
      p_request: claims.actionId,
    });
    if (!updated) throw new Error("unauthorized");
  }
  return {
    message:
      b.action === "confirm"
        ? "You’re in. Welcome to La Cultura."
        : "You have been unsubscribed from marketing. Purchase access stays available.",
  };
}
export async function analyticsEvent(req: Request, b: Record<string, unknown>) {
  if (
    req.headers.get("origin") !== site() ||
    !landingPageEventTypes.some((event) => event === b.event) ||
    typeof b.releaseId !== "string" ||
    !Object.hasOwn(catalog.releaseCampaigns, b.releaseId) ||
    (b.event === "streaming_click"
      ? !landingPagePlatforms.some((platform) => platform === b.platform)
      : b.platform !== undefined)
  )
    throw new Error("invalid_request");
  if ("measurement" in b) return streamConversion(req, b);
  if (b.aggregate === true) {
    if (
      typeof b.group !== "string" ||
      !Object.hasOwn(trafficGroups, b.group) ||
      (b.group === "12_uvas_nye_2027" && b.releaseId !== "12-uvas") ||
      Object.keys(b).some(
        (k) =>
          !["aggregate", "event", "platform", "group", "releaseId"].includes(k),
      ) ||
      /bot|crawler|spider|headless/i.test(req.headers.get("user-agent") ?? "")
    )
      throw new Error("invalid_request");
    await rpc("increment_release_counter", {
      p_artist: catalog.artistId,
      p_release: b.releaseId,
      p_traffic: b.group,
      p_event: b.event,
      p_platform: b.platform ?? "",
    });
    return { accepted: true };
  }
  if (b.consent !== true || !uuid(b.eventId) || !uuid(b.sessionId))
    throw new Error("invalid_request");
  const attribution = sanitizeLandingPageAttribution(b.attribution);
  const { error } = await db()
    .from("landing_page_events")
    .upsert(
      {
        artist_id: catalog.artistId,
        event_id: b.eventId,
        session_id: b.sessionId,
        release_id: b.releaseId,
        event_type: b.event,
        platform: b.platform,
        ...attribution,
      },
      { onConflict: "event_id", ignoreDuplicates: true },
    );
  if (error) throw new Error("database_unavailable");
  return { accepted: true };
}

export async function deliverLeadMagnet(
  _req: Request,
  b: Record<string, unknown>,
) {
  const claims = await verify(b.token, "reward");
  if (claims.actionId !== undefined) {
    if (!uuid(claims.actionId)) throw new Error("unauthorized");
    const { data: job, error } = await db()
      .from("delivery_jobs")
      .select("payload")
      .eq("artist_id", claims.artist)
      .eq("fan_id", claims.sub)
      .eq("kind", "capture")
      .eq("dedupe_key", `capture:${claims.actionId}`)
      .maybeSingle();
    if (error) throw new Error("database_unavailable");
    if (job?.payload?.rewardId !== wallpaperPackId)
      throw new Error("unauthorized");
    return { links: await signWallpaperPack() };
  }
  return {
    links: [
      { title: "Acción wallpaper", url: await signedFile("lead-magnet") },
    ],
  };
}

export async function revokeMeasurement(
  _req: Request,
  b: Record<string, unknown>,
) {
  if (!Array.isArray(b.tokens) || b.tokens.length > 20)
    throw new Error("invalid_request");
  for (const value of b.tokens) {
    let claims;
    try {
      claims = await verify(value, "status");
    } catch {
      try {
        claims = await verify(value, "measurement");
      } catch {
        continue;
      }
    }
    if (claims.scope === "measurement" && claims.actionId) {
      const { error } = await db()
        .from("delivery_jobs")
        .update({ status: "skipped" })
        .eq("fan_id", claims.sub)
        .eq("dedupe_key", `meta:capture:${claims.actionId}`)
        .eq("kind", "meta")
        .in("status", ["pending", "processing"]);
      if (error) throw new Error("database_unavailable");
    } else if (claims.scope === "status") {
      const { error } = await db()
        .from("checkout_attempts")
        .update({ analytics_consent: false, meta_context: null })
        .eq("id", claims.sub)
        .eq("artist_id", catalog.artistId);
      if (error) throw new Error("database_unavailable");
      const { data: p, error: purchaseError } = await db()
        .from("purchases")
        .select("id")
        .eq("checkout_attempt_id", claims.sub)
        .maybeSingle();
      if (purchaseError) throw new Error("database_unavailable");
      const keys = [`meta:checkout:${claims.sub}`];
      if (p) keys.push(`meta:purchase:${p.id}`, `meta:unlock:${p.id}`);
      const { error: jobError } = await db()
        .from("delivery_jobs")
        .update({ status: "skipped" })
        .in("dedupe_key", keys)
        .eq("kind", "meta")
        .in("status", ["pending", "processing"]);
      if (jobError) throw new Error("database_unavailable");
    }
  }
  return { revoked: true };
}
