import type { AnalyticsEvent } from "../../supabase/shared/contracts";
import { runtime } from "../config/runtime";
import type { LandingPagePlatform } from "../../supabase/shared/landing-pages";

export const streamingEvents = {
  spotify: "SpotifyClick",
  appleMusic: "AppleMusicClick",
  youtube: "YouTubeMusicClick",
  amazonMusic: "AmazonMusicClick",
  tidal: "TidalClick",
} as const satisfies Record<LandingPagePlatform, string>;

export type MetaEvent =
  | Exclude<AnalyticsEvent, "DSPClick">
  | "ViewContent"
  | (typeof streamingEvents)[LandingPagePlatform];
type MetaValue = string | number | string[];
const methods = {
  PageView: "track",
  ViewContent: "track",
  SpotifyClick: "trackCustom",
  AppleMusicClick: "trackCustom",
  YouTubeMusicClick: "trackCustom",
  AmazonMusicClick: "trackCustom",
  TidalClick: "trackCustom",
  Lead: "track",
  InitiateCheckout: "track",
  Purchase: "track",
  VaultUnlock: "trackCustom",
  MusicPreviewStarted: "trackCustom",
  FanSignupViewed: "trackCustom",
  FanSignupStarted: "trackCustom",
  RewardDownloadClicked: "trackCustom",
} satisfies Record<MetaEvent, "track" | "trackCustom">;

type Pixel = ((...args: unknown[]) => void) & {
  queue: IArguments[];
  loaded: boolean;
  version: string;
  disablePushState: boolean;
  push?: Pixel;
  callMethod?: (...args: unknown[]) => void;
  getState?: () => { pixels?: { id: string }[] };
};

declare global {
  interface Window {
    fbq?: Pixel;
    _fbq?: Pixel;
  }
}

let active = false;
let scriptFailed = false;
let initRequested = false;
let pendingScript: HTMLScriptElement | undefined;

function createQueue() {
  const queue: IArguments[] = [];
  const fbq: Pixel = Object.assign(
    function () {
      // Match the command entries in Meta's browser bootstrap.
      // eslint-disable-next-line prefer-rest-params
      const command = arguments;
      if (fbq.callMethod) Reflect.apply(fbq.callMethod, fbq, command);
      else queue.push(command);
    },
    { queue, loaded: true, version: "2.0", disablePushState: true },
  );
  fbq.push = fbq;
  window.fbq = window._fbq = fbq;
  return fbq;
}

function loadSdk(fbq: Pixel) {
  if (fbq.callMethod || pendingScript) return;
  const src = "https://connect.facebook.net/en_US/fbevents.js";
  const existing = document.head.querySelector<HTMLScriptElement>(
    `script[src="${src}"]`,
  );
  const script = existing ?? document.createElement("script");
  pendingScript = script;
  script.addEventListener(
    "error",
    () => {
      scriptFailed = true;
      initRequested = false;
      active = false;
      if (!fbq.callMethod && Array.isArray(fbq.queue)) fbq.queue.length = 0;
    },
    { once: true },
  );
  if (!existing) {
    script.src = src;
    script.async = true;
    script.referrerPolicy = "no-referrer";
    document.head.append(script);
  }
}

export const metaPixel = {
  discardPendingEvents() {
    const fbq = window.fbq;
    if (!fbq || fbq.callMethod || !Array.isArray(fbq.queue)) return;
    const setup = fbq.queue.filter(
      ([command]) => command !== "track" && command !== "trackCustom",
    );
    fbq.queue.splice(0, fbq.queue.length, ...setup);
  },
  revoke() {
    if (!active) return false;
    active = false;
    try {
      const fbq = window.fbq;
      if (fbq && !fbq.callMethod && Array.isArray(fbq.queue)) {
        // An SDK that arrives after withdrawal must not register or replay.
        fbq.queue.length = 0;
        initRequested = false;
        fbq("consent", "revoke");
        return true;
      }
      fbq?.("consent", "revoke");
    } catch {
      // The app's consent gate still blocks all later calls.
    }
    return false;
  },
  track(
    event: MetaEvent,
    data: Record<string, MetaValue>,
    id?: string,
    explicitConsent = true,
  ) {
    if (!runtime.isProductionSite || !runtime.pixelConfigured || scriptFailed)
      return false;
    try {
      const fbq = window.fbq ?? createQueue();
      if (!fbq.callMethod && !Array.isArray(fbq.queue)) return false;
      if (!active) {
        // A policy-eligible tap is not a listener consent decision.
        if (explicitConsent) fbq("consent", "grant");
        active = true;
      }
      if (!initRequested) {
        // An init processed while revoked does not register this pixel.
        const registered = fbq
          .getState?.()
          .pixels?.some(({ id }) => id === runtime.pixelId);
        if (!registered) {
          fbq.disablePushState = true;
          fbq("set", "autoConfig", false, runtime.pixelId);
          fbq("init", runtime.pixelId);
        }
        initRequested = true;
      }
      loadSdk(fbq);
      fbq(methods[event], event, data, { eventID: id ?? crypto.randomUUID() });
      return true;
    } catch {
      return false;
    }
  },
};
