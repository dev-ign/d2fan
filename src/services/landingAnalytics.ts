import {
  landingPageCampaignParameters,
  sanitizeLandingPageAttribution,
  type LandingPageAttribution,
  type LandingPageEventRequest,
  type LandingPagePlatform,
} from "../../supabase/shared/landing-pages";
import { uuid } from "../../supabase/shared/validation";
import { runtime } from "../config/runtime";
import { api } from "./api";

export const landingConsentKey = "jona:landingMeasurement";
const sessionKey = "jona:landingAnalyticsSession:v1";
type Session = { id: string; entry: LandingPageAttribution };
export type LandingAction =
  | {
      event: "streaming_click";
      platform: LandingPagePlatform;
      eventId?: string;
    }
  | { event: Exclude<LandingPageEventRequest["event"], "streaming_click"> };
const referrals = new Map(
  Object.entries({
    "www.facebook.com": "facebook",
    "m.facebook.com": "facebook",
    "l.facebook.com": "facebook",
    "lm.facebook.com": "facebook",
    "instagram.com": "instagram",
    "www.instagram.com": "instagram",
    "l.instagram.com": "instagram",
    "www.google.com": "google",
    "www.youtube.com": "youtube",
    "www.tiktok.com": "tiktok",
  }),
);

let consent = false;
let session: Session | undefined;
let entry: LandingPageAttribution | undefined;
try {
  consent = localStorage.getItem(landingConsentKey) === "yes";
} catch {
  // Where storage is blocked, choice and attribution stay in this document.
}

function referrerAttribution(): LandingPageAttribution {
  try {
    const referrer = new URL(document.referrer);
    const source = referrals.get(referrer.hostname);
    if (source && referrer.protocol === "https:")
      return { utm_source: source, utm_medium: "referral" };
  } catch {
    // Direct and unknown traffic have no referrer label.
  }
  return {};
}

function getSession(): Session {
  if (session) return session;
  try {
    const saved = JSON.parse(sessionStorage.getItem(sessionKey) ?? "null");
    if (uuid(saved?.id))
      return (session = {
        id: saved.id,
        entry: sanitizeLandingPageAttribution(saved.entry),
      });
  } catch {
    // Session can still be scoped to this document.
  }
  session = { id: crypto.randomUUID(), entry: entry ?? {} };
  try {
    sessionStorage.setItem(sessionKey, JSON.stringify(session));
  } catch {
    // Session can still be scoped to this document.
  }
  return session;
}

export const landingAnalytics = {
  allowed: () => consent,
  observeEntry(search: string) {
    if (entry || !runtime.isProductionSite) return;
    const params = new URLSearchParams(search);
    const tags = sanitizeLandingPageAttribution(
      Object.fromEntries(
        landingPageCampaignParameters.map((field) => [
          field,
          params.get(field),
        ]),
      ),
    );
    entry = Object.keys(tags).length ? tags : referrerAttribution();
  },
  setConsent(value: boolean) {
    consent = value;
    if (!value) {
      session = undefined;
      entry = undefined;
      try {
        sessionStorage.removeItem(sessionKey);
      } catch {
        // No browser storage available.
      }
    }
  },
  record(fields: LandingAction & { releaseId: string }, sameSession?: string) {
    if (!consent || !runtime.isProductionSite || !runtime.api) return;
    if (sameSession && sameSession !== session?.id) return;
    try {
      const { id, entry } = getSession();
      const event: LandingPageEventRequest = {
        ...fields,
        consent: true,
        eventId:
          (fields.event === "streaming_click" && fields.eventId) ||
          crypto.randomUUID(),
        sessionId: id,
        attribution: entry,
      };
      void api("analytics-event", event, runtime.api, { keepalive: true });
      return id;
    } catch {
      // Listening must work when analytics are unavailable.
    }
  },
};
