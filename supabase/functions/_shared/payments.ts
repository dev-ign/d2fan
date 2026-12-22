import { catalog, db } from "./platform.ts";
import Stripe from "npm:stripe@22.0.0";

import targets from "../../shared/payment-targets.json" with { type: "json" };

export type PaymentMode = "test" | "live";
export interface PaymentContext {
  mode: PaymentMode;
  accountId: string;
}

// Public merchant identifiers, pinned independently of the supplied key.
const merchants = {
  live: "acct_1UU9EdFU4mYiUHZF",
  test: "acct_1UU6trFaxpknY0U7",
};

// Authorization of existing purchases must not depend on new-sale flags
// or on Stripe being reachable during a key rotation.
export function paymentContext(request?: Request): PaymentContext {
  const mode = Deno.env.get("STRIPE_PAYMENT_MODE");
  const accountId = Deno.env.get("STRIPE_ACCOUNT_ID");
  const project = Deno.env.get("SUPABASE_URL") ?? "";
  const site = Deno.env.get("PUBLIC_SITE_URL");
  const deployment = Deno.env.get("DENO_DEPLOYMENT_ID");
  const projectRef = new URL(targets.productionProject).hostname.split(".")[0];
  if (
    (mode !== "test" && mode !== "live") ||
    accountId !== merchants[mode] ||
    (request && request.headers.get("origin") !== site) ||
    (mode === "live"
      ? project !== targets.productionProject ||
        site !== targets.productionSite ||
        !deployment?.startsWith(projectRef + "_") ||
        !/^[a-z0-9]+_[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}_[1-9][0-9]*$/.test(
          deployment,
        )
      : !targets.localProjects.includes(project) ||
        (site !== "http://localhost:5173" && site !== "https://localhost:5173"))
  )
    throw new Error("payment_configuration");
  return { mode, accountId };
}

export function paymentConfiguration(
  request?: Request,
): PaymentContext & { key: string } {
  const { mode, accountId } = paymentContext(request);
  const key = Deno.env.get("STRIPE_SECRET_KEY") ?? "";
  // Claimable Stripe CLI sandboxes issue restricted test-only keys.
  const keyTypes = mode === "test" ? "sk|rk|rkcs" : "sk|rk";
  if (!new RegExp(`^(${keyTypes})_${mode}_[A-Za-z0-9_]+$`).test(key))
    throw new Error("payment_configuration");
  return { mode, accountId, key };
}

export function stripe(config = paymentConfiguration()) {
  return new Stripe(config.key, { httpClient: Stripe.createFetchHttpClient() });
}

export async function verifyStripeAccount(
  client: Stripe,
  context: PaymentContext,
) {
  if ((await client.accounts.retrieveCurrent()).id !== context.accountId)
    throw new Error("payment_configuration");
}

export function stripeModeMatches(
  object: { livemode?: boolean },
  mode: PaymentMode,
) {
  return object.livemode === (mode === "live");
}

export function checkoutSessionIdMatches(
  id: unknown,
  mode: PaymentMode,
): id is string {
  return typeof id === "string" && id.startsWith(`cs_${mode}_`);
}

export function checkoutUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return (
      url.origin === "https://checkout.stripe.com" &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

export function attemptModeMatches(
  attempt: {
    payment_mode: unknown;
    stripe_account_id: unknown;
    stripe_session_id: unknown;
  },
  context: PaymentContext,
) {
  if (!checkoutSessionIdMatches(attempt.stripe_session_id, context.mode))
    return false;
  // Preserve unbound historical rows for reconciliation only.
  return (
    attempt.payment_mode === context.mode &&
    attempt.stripe_account_id === context.accountId
  );
}

// The composite FK binds the attempt to this purchase and artist. Never
// infer the merchant from a fan ID, a file slug or a bearer token.
export function scopedPurchases(context: PaymentContext) {
  return db()
    .from("purchases")
    .select(
      "id,fan_id,purpose,status,amount_minor,currency,vault_item_slug,checkout_attempts!inner(payment_mode,stripe_account_id,transaction_locale)",
    )
    .eq("artist_id", catalog.artistId)
    .eq("checkout_attempts.payment_mode", context.mode)
    .eq("checkout_attempts.stripe_account_id", context.accountId)
    .eq("checkout_attempts.status", "completed")
    .like("stripe_checkout_session_id", `cs\\_${context.mode}\\_%`)
    .in("status", ["paid", "partially_refunded"]);
}
