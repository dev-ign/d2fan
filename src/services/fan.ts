import type {
  CaptureRequest,
  CaptureResponse,
  CheckoutRequest,
  CheckoutResponse,
  CheckoutStatus,
  RecoveryResponse,
  RewardDownload,
} from "../../supabase/shared/contracts";
import { api } from "./api";
import { catalog, runtime } from "../config/runtime";

// Referrers are disabled. Send only a public release slug, never a URL or query.
function measuredRequest(request: CaptureRequest | CheckoutRequest) {
  if (!("analyticsConsent" in request) || !request.analyticsConsent)
    return request;
  const release = /^\/music\/([a-z0-9-]+)\/?$/.exec(location.pathname)?.[1];
  return release && Object.hasOwn(catalog.releaseCampaigns, release)
    ? { ...request, eventRelease: release }
    : request;
}

export const fanService = {
  capture: (request: CaptureRequest, testing = false) =>
    api<CaptureResponse>(
      "capture-fan",
      measuredRequest(request),
      testing ? runtime.paymentTestApi : runtime.api,
    ),
  recover: (email: string) =>
    api<RecoveryResponse>("recover-access", { email }, runtime.paymentApi),
};
export const checkoutService = {
  create: (request: CheckoutRequest) =>
    api<CheckoutResponse>(
      "create-checkout",
      measuredRequest(request),
      request.operatorTestToken ? runtime.paymentTestApi : runtime.paymentApi,
    ),
  status: (token: string) =>
    api<CheckoutStatus>(
      "checkout-status",
      { token },
      runtime.paymentTestApi || runtime.paymentApi,
    ),
};
export const vaultService = {
  reward: (token: string) =>
    api<{ links: RewardDownload[] }>("deliver-lead-magnet", {
      token,
    }),
  redeem: (token: string) =>
    api<{ links: { title: string; url: string }[] }>(
      "redeem-vault",
      { token },
      runtime.paymentTestApi || runtime.paymentApi,
    ),
  consent: (token: string, action: "confirm" | "unsubscribe") =>
    api<{ message: string }>("manage-consent", { token, action }),
};
