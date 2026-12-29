import type {
  TrafficGroup,
  LandingPageEventRequest,
} from "../../supabase/shared/landing-pages";
import { runtime } from "../config/runtime";

export function trafficGroup(
  search: string,
  releaseId: string,
  referrer: string,
): TrafficGroup {
  const params = new URLSearchParams(search);
  const [source, medium, campaign] = [
    "utm_source",
    "utm_medium",
    "utm_campaign",
  ].map((key) => {
    const values = params.getAll(key);
    if (!values.length) return "";
    return values.length === 1 && /^[a-z0-9_-]{1,64}$/i.test(values[0])
      ? values[0].toLowerCase()
      : "!";
  });
  if ([source, medium, campaign].includes("!")) return "unknown";
  if (
    source === "intellijend" &&
    medium === "paid_social" &&
    campaign === "12_uvas_nye_2027" &&
    releaseId === "12-uvas"
  )
    return campaign;
  if (["instagram", "ig"].includes(source)) {
    if (["paid_social", "paid"].includes(medium)) return "instagram_paid";
    if (["organic_social", "organic"].includes(medium))
      return "instagram_organic";
  }
  if (source === "youtube" && ["organic_social", "organic"].includes(medium))
    return "youtube_organic";
  if (medium === "referral") return "referral";
  if (search) return "unknown";
  return referrer ? "referral" : "direct";
}

// Never forward a session or Meta ID, even for fully opted-in visitors.
export function countActivity(
  releaseId: string,
  group: TrafficGroup,
  event: LandingPageEventRequest["event"],
  platform?: LandingPageEventRequest["platform"],
) {
  return sendActivity({ aggregate: true, releaseId, group, event, platform });
}

// No cookies, referrers, persistent retries on handoff.
export function sendActivity(body: object, signal?: AbortSignal) {
  if (!runtime.isProductionSite || !runtime.api) return false;
  try {
    const send = () =>
      fetch(runtime.api + "/analytics-event", {
        method: "POST",
        keepalive: true,
        credentials: "omit",
        referrerPolicy: "no-referrer",
        headers: {
          "Content-Type": "application/json",
          apikey: runtime.publishableKey,
        },
        signal,
        body: JSON.stringify(body),
      });
    // Only ID-protected conversions may retry. Never replay an aggregate count.
    void send()
      .then(
        (response) => {
          if (signal && !signal.aborted && response.status === 503)
            return send();
        },
        () => {
          if (signal && !signal.aborted) return send();
        },
      )
      .catch(() => {});

    return true;
  } catch {
    return false;
  }
}
