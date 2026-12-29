import { runtime } from "../config/runtime";
import { artist, releases } from "../data/content";
import type { MusicRelease } from "../domain/types";
import type { LandingPagePlatform } from "../../supabase/shared/landing-pages";
import { countActivity, sendActivity, trafficGroup } from "./aggregate";
import { api } from "./api";
import {
  landingAnalytics,
  landingConsentKey,
  type LandingAction,
} from "./landingAnalytics";
import { metaPixel, streamingEvents, type MetaEvent } from "./metaPixel";

import { forgetHistory, syncAttributionStorage } from "./attribution";

const globalPrivacyControl =
  "globalPrivacyControl" in navigator &&
  navigator.globalPrivacyControl === true;
const metaConsentKey = "jona:measurement";
const contextsKey = "jona:measurementContexts";
let consent = false;
let aggregateDefault = false;
let streamingPolicy: string | undefined;
let policyExpires = 0;
let streamingRequests = new AbortController();
const aggregateKey = "jona:releaseCounters";
let counterChoice: boolean | undefined = false;
let siteUndecided = false;
let metaUndecided = false;
const aggregateAllowed = () =>
  counterChoice ?? (siteUndecided && aggregateDefault);
const streamingAllowed = () =>
  consent ||
  (metaUndecided &&
    !!streamingPolicy &&
    Date.now() < policyExpires &&
    !globalPrivacyControl);
let withdrawals = 0;
let contexts: string[] = [];
try {
  consent =
    !globalPrivacyControl && localStorage.getItem(metaConsentKey) === "yes";
  const counters =
    localStorage.getItem(aggregateKey) ??
    localStorage.getItem(landingConsentKey);
  counterChoice = counters === null ? undefined : counters === "yes";
  siteUndecided = localStorage.getItem(landingConsentKey) === null;
  metaUndecided = localStorage.getItem(metaConsentKey) === null;
  contexts = JSON.parse(sessionStorage.getItem(contextsKey) ?? "[]");
} catch {
  // Tracking stays opt-in when storage is blocked.
}

type Page = {
  path: string;
  safe: boolean;
  release?: MusicRelease;
  language: string;
  clickId?: string;
  metaView: boolean;
  firstPartyView: boolean;
  aggregateView: boolean;
  group: ReturnType<typeof trafficGroup>;
};
let page: Page | undefined;

const safeHash = (hash: string) =>
  !hash || /^#(?:music|release-signup|top|vault|stay-close)$/.test(hash);
const pathKey = (path: string) => path.replace(/\/+$/, "") || "/";
const publicPath = (path: string) =>
  path === "/" ||
  path === "/privacy" ||
  releases.some(({ slug }) => path === `/music/${slug}`);

function activePage() {
  if (
    page?.safe &&
    page.path === pathKey(location.pathname) &&
    safeHash(location.hash)
  )
    return page;
}

function replaceQuery(search: string) {
  try {
    history.replaceState(
      history.state,
      "",
      location.pathname + search + location.hash,
    );
  } catch {
    // Browsers may limit history changes. The tracking gate checks the actual URL.
  }
}

function exposeClickId(current: Page) {
  if (!current.clickId) return;
  const search = `?${new URLSearchParams({ fbclid: current.clickId })}`;
  if (!location.search) replaceQuery(search);
}

function withdrawStreaming() {
  revokeMeta();
  streamingRequests.abort();
  streamingRequests = new AbortController();
}

function revokeMeta() {
  if (metaPixel.revoke() && page) {
    page.metaView = false;
  }
  if (page?.clickId && location.search === `?fbclid=${page.clickId}`)
    replaceQuery("");
  if (page) page.clickId = undefined;
}

function safeMetaQuery() {
  return (
    !location.search ||
    (Boolean(page?.clickId) && location.search === `?fbclid=${page?.clickId}`)
  );
}

function releaseDetails(release: MusicRelease) {
  return {
    content_ids: [release.id],
    content_name: release.title,
    content_category: "music_release",
    landing_page_id: release.id,
    release_slug: release.slug,
  };
}

function trackPageViews() {
  const current = activePage();
  if (!current) {
    revokeMeta();
    return;
  }
  const { release, language } = current;
  if (release && !current.aggregateView && aggregateAllowed())
    current.aggregateView = countActivity(
      release.id,
      current.group,
      "release_view",
    );
  if (consent && runtime.isProductionSite && runtime.pixelConfigured) {
    exposeClickId(current);
    if (safeMetaQuery()) {
      const details = { ...(release && releaseDetails(release)), language };
      if (!current.metaView)
        current.metaView = metaPixel.track("PageView", details);
    }
  }
  if (release && !current.firstPartyView)
    current.firstPartyView = Boolean(
      landingAnalytics.record({ event: "release_view", releaseId: release.id }),
    );
}

function recordLanding(
  release: MusicRelease,
  fields: LandingAction,
  sameSession?: string,
) {
  const current = activePage();
  if (current?.release?.id !== release.id) return;
  trackPageViews();
  return landingAnalytics.record(
    { ...fields, releaseId: release.id },
    sameSession,
  );
}

function rememberPreference(key: string, value: boolean) {
  try {
    localStorage.setItem(key, value ? "yes" : "no");
  } catch {
    // The current document still honors the selection.
  }
}

function setLandingConsent(value: boolean) {
  siteUndecided = false;
  const withdrawn = !value && landingAnalytics.allowed();
  landingAnalytics.setConsent(value);
  if (withdrawn) forgetHistory();
  syncAttributionStorage();
  if (!value && page) page.firstPartyView = false;
  if (value) trackPageViews();
}

export const analytics = {
  globalPrivacyControl,
  async loadPolicy() {
    if (!runtime.isProductionSite || (!siteUndecided && !metaUndecided)) return;
    try {
      const early = (
        window as Window & { releasePolicy?: Promise<Response | null> }
      ).releasePolicy;
      const response = await (early ??
        fetch("/api/measurement-policy", {
          credentials: "omit",
          referrerPolicy: "no-referrer",
          cache: "no-store",
          signal: AbortSignal.timeout(4000),
        }));
      if (!response?.ok) return;
      const policy = await response.json();
      policyExpires = policy.expires;
      aggregateDefault = policy.aggregate === true;
      streamingPolicy =
        typeof policy.streamingAds === "string"
          ? policy.streamingAds
          : undefined;
      trackPageViews();
    } catch {
      /* Unknown regions require explicit grants. */
    }
  },
  allowed: () => consent,
  // Local only. A later opt-in cannot revive an action withdrawn in flight.
  measurementGrant: () => (consent ? withdrawals : undefined),
  aggregateAllowed,
  landingAllowed: landingAnalytics.allowed,
  hasConsentChoice() {
    try {
      return [metaConsentKey, landingConsentKey].every((key) => {
        const value = localStorage.getItem(key);
        return value === "yes" || value === "no";
      });
    } catch {
      return false;
    }
  },
  setLandingConsent(value: boolean, counters = value) {
    counterChoice = counters;
    rememberPreference(aggregateKey, counters);
    rememberPreference(landingConsentKey, value);
    setLandingConsent(value);
    if (!value && counters) trackPageViews();
  },
  remember(token: string, grant?: number) {
    // Consent may have changed while the server was processing this action.
    const cancelled =
      grant !== undefined && (!consent || grant !== withdrawals);
    if (cancelled)
      void api("revoke-measurement", { tokens: [token] }, runtime.api, {
        keepalive: true,
      });
    contexts = [...new Set([...contexts, token])].slice(-20);
    try {
      sessionStorage.setItem(contextsKey, JSON.stringify(contexts));
    } catch {
      // Optional storage.
    }
    return grant !== undefined && !cancelled;
  },
  async setConsent(value: boolean) {
    metaUndecided = false;
    value = value && !globalPrivacyControl;
    if (consent && !value) withdrawals++;
    consent = value;
    rememberPreference(metaConsentKey, value);
    if (value) trackPageViews();
    else {
      withdrawStreaming();
    }
    return !value && contexts.length
      ? (await api("revoke-measurement", { tokens: contexts })).success
      : true;
  },
  observePage(
    route: { pathname: string; search: string; hash: string },
    release: MusicRelease | undefined,
    language: string,
  ) {
    const path = pathKey(route.pathname);
    const safe = publicPath(path) && safeHash(route.hash);
    if (page?.path !== path) {
      if (page?.release && !consent) revokeMeta();
      metaPixel.discardPendingEvents();
      page = {
        path,
        safe,
        release,
        language,
        metaView: false,
        firstPartyView: false,
        aggregateView: false,
        group: trafficGroup(
          route.search,
          release?.id ?? "",
          page ? "internal" : document.referrer,
        ),
      };
    }
    page.safe = safe;
    page.release = release;
    page.language = language;
    if (safe) {
      landingAnalytics.observeEntry(route.search);
      if (runtime.isProductionSite && runtime.pixelConfigured) {
        const clickId = new URLSearchParams(route.search).get("fbclid");
        if (clickId && /^[a-z0-9_-]{24,500}$/i.test(clickId))
          page.clickId = clickId;
      }
    }
    trackPageViews();
  },
  track(
    event: MetaEvent,
    details: Record<string, string | number> = {},
    id?: string,
    release?: MusicRelease,
  ) {
    if (
      !consent ||
      !publicPath(pathKey(location.pathname)) ||
      !safeMetaQuery() ||
      !safeHash(location.hash)
    )
      return false;
    const data = {
      ...(release && releaseDetails(release)),
      ...Object.fromEntries(
        [
          "value",
          "currency",
          "release_slug",
          "platform",
          "placement",
          "language",
          "reward_id",
          "wallpaper_device",
        ]
          .filter((key) => details[key] !== undefined)
          .map((key) => [key, details[key]]),
      ),
    };
    return metaPixel.track(event, data, id);
  },
  trackStreaming(release: MusicRelease, platform: LandingPagePlatform) {
    const current = activePage();
    if (
      !current ||
      (current.path !== "/" && current.release?.id !== release.id)
    )
      return;
    if (!runtime.isProductionSite) return;
    if (current.release && aggregateAllowed()) {
      if (!current.aggregateView) trackPageViews();
      countActivity(release.id, current.group, "streaming_click", platform);
    }
    const eligible = current.release ? streamingAllowed() : consent;
    if (!eligible && !landingAnalytics.allowed()) return;
    // One interaction ID ties the two Pixel events to the single landing click.
    // Home menu clicks are eligible for ads but are not landing-page sessions.
    const eventId = crypto.randomUUID?.();
    if (current.release)
      recordLanding(release, { event: "streaming_click", platform, eventId });
    if (!eligible || !eventId || runtime.pixelId !== "377343805203301") return;
    if (!consent) exposeClickId(current);
    if (!safeMetaQuery()) return;
    const details = {
      ...releaseDetails(release),
      artist: release.artistCredit ?? artist.displayName,
      platform,
      placement: current.path === "/" ? "home" : "release_page",
      language: current.language,
    };
    sendActivity(
      {
        event: "streaming_click",
        eventId,
        releaseId: release.id,
        platform,
        placement: details.placement,
        language: details.language,
        measurement: consent ? "explicit" : streamingPolicy,
        clickId: current.clickId,
      },
      streamingRequests.signal,
    );
    metaPixel.track("ViewContent", details, eventId, consent);
    metaPixel.track(
      streamingEvents[platform],
      details,
      eventId + ":" + platform,
      consent,
    );
  },
  previewStarted(release: MusicRelease, pathname: string, language: string) {
    if (location.pathname !== pathname) return;
    this.track(
      "MusicPreviewStarted",
      {
        release_slug: release.slug,
        placement: pathname === "/" ? "home" : "release_page",
        language,
      },
      undefined,
      release,
    );
    const session = recordLanding(release, { event: "preview_start" });
    const current = activePage();
    const counted =
      current?.release?.id === release.id &&
      aggregateAllowed() &&
      countActivity(release.id, current.group, "preview_start");
    if (session || counted) {
      let completed = false;
      return () => {
        if (completed) return;
        completed = true;
        if (counted && current === activePage() && aggregateAllowed())
          countActivity(release.id, current.group, "preview_complete");
        if (session)
          recordLanding(release, { event: "preview_complete" }, session);
      };
    }
  },
};

window.addEventListener("storage", (event) => {
  if (event.key === aggregateKey || event.key === null) {
    counterChoice = event.newValue === "yes";
    if (counterChoice) trackPageViews();
  }
  if (event.key === landingConsentKey || event.key === null)
    setLandingConsent(event.newValue === "yes");
  if (event.key === metaConsentKey || event.key === null) {
    metaUndecided = false;
    if (consent && event.newValue !== "yes") withdrawals++;
    consent = !globalPrivacyControl && event.newValue === "yes";
    if (consent) trackPageViews();
    else {
      withdrawStreaming();
      if (contexts.length) void api("revoke-measurement", { tokens: contexts });
    }
  }
});
