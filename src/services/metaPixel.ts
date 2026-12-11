import type { AnalyticsEvent } from "../../supabase/shared/contracts";
import { runtime } from "../config/runtime";

export type MetaEvent = Exclude<AnalyticsEvent, "DSPClick"> | "ViewContent";
type MetaValue = string | number | string[];
const methods = {
  PageView: "track",
  ViewContent: "track",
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
  queue: unknown[][];
  loaded: boolean;
  version: string;
  disablePushState: boolean;
  push?: Pixel;
  callMethod?: (...args: unknown[]) => void;
};

declare global {
  interface Window {
    fbq?: Pixel;
    _fbq?: Pixel;
  }
}

let active = false;
let failed = false;
let ownPixel: Pixel | undefined;

function initialize() {
  const queue: unknown[][] = [];
  const fbq: Pixel = Object.assign(
    (...args: unknown[]) => {
      if (fbq.callMethod) fbq.callMethod(...args);
      else queue.push(args);
    },
    { queue, loaded: true, version: "2.0", disablePushState: true },
  );
  fbq.push = fbq;
  window.fbq = window._fbq = ownPixel = fbq;
  fbq("consent", "revoke");
  fbq("set", "autoConfig", false, runtime.pixelId);
  fbq("init", runtime.pixelId);

  const script = document.createElement("script");
  script.src = "https://connect.facebook.net/en_US/fbevents.js";
  script.async = true;
  script.referrerPolicy = "no-referrer";
  script.addEventListener(
    "error",
    () => {
      failed = true;
      queue.length = 0;
    },
    { once: true },
  );
  document.head.append(script);
  return fbq;
}

export const metaPixel = {
  discardPendingEvents() {
    const fbq = window.fbq;
    if (!fbq || fbq !== ownPixel || fbq.callMethod) return;
    const setup = fbq.queue.filter(
      ([command]) => command !== "track" && command !== "trackCustom",
    );
    fbq.queue.splice(0, fbq.queue.length, ...setup);
  },
  revoke() {
    if (!active) return;
    active = false;
    try {
      const fbq = window.fbq;
      if (fbq && fbq === ownPixel && !fbq.callMethod) {
        // A slow or blocked SDK must not replay events after withdrawal.
        const setup = fbq.queue.filter(
          ([command]) => command === "set" || command === "init",
        );
        fbq.queue.splice(0, fbq.queue.length, ...setup);
        fbq.queue.unshift(["consent", "revoke"]);
      }
      fbq?.("consent", "revoke");
    } catch {
      // The app's consent gate still blocks all later calls.
    }
  },
  track(event: MetaEvent, data: Record<string, MetaValue>, id?: string) {
    if (!runtime.isProductionSite || !runtime.pixelConfigured || failed)
      return false;
    try {
      const fbq = window.fbq ?? initialize();
      if (!active) {
        fbq("consent", "grant");
        active = true;
      }
      fbq(methods[event], event, data, { eventID: id ?? crypto.randomUUID() });
      return true;
    } catch {
      return false;
    }
  },
};
