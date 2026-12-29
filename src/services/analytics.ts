import { runtime } from "../config/runtime";
import { artist, releases } from "../data/content";
import type { MusicRelease } from "../domain/types";
import type { LandingPagePlatform } from "../../supabase/shared/landing-pages";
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
let withdrawals = 0;
let contexts: string[] = [];
try {
  consent =
    !globalPrivacyControl && localStorage.getItem(metaConsentKey) === "yes";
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
  const withdrawn = !value && landingAnalytics.allowed();
  landingAnalytics.setConsent(value);
  if (withdrawn) forgetHistory();
  syncAttributionStorage();
  if (!value && page) page.firstPartyView = false;
  if (value) trackPageViews();
}

export const analytics = {
  globalPrivacyControl,
  allowed: () => consent,
  // Local only. A later opt-in cannot revive an action withdrawn in flight.
  measurementGrant: () => (consent ? withdrawals : undefined),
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
  setLandingConsent(value: boolean) {
    rememberPreference(landingConsentKey, value);
    setLandingConsent(value);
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
    value = value && !globalPrivacyControl;
    if (consent && !value) withdrawals++;
    consent = value;
    rememberPreference(metaConsentKey, value);
    if (value) trackPageViews();
    else revokeMeta();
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
      metaPixel.discardPendingEvents();
      page = {
        path,
        safe,
        release,
        language,
        metaView: false,
        firstPartyView: false,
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
    if (!runtime.isProductionSite || (!consent && !landingAnalytics.allowed()))
      return;
    // One interaction ID ties the two Pixel events to the single landing click.
    // Home menu clicks are eligible for ads but are not landing-page sessions.
    const eventId = crypto.randomUUID?.();
    if (current.release)
      recordLanding(release, { event: "streaming_click", platform, eventId });
    if (!consent || !safeMetaQuery()) return;
    const details = {
      ...releaseDetails(release),
      artist: release.artistCredit ?? artist.displayName,
      platform,
      placement: current.path === "/" ? "home" : "release_page",
      language: current.language,
    };
    metaPixel.track("ViewContent", details, eventId);
    metaPixel.track(
      streamingEvents[platform],
      details,
      eventId && eventId + ":" + platform,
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
    if (session)
      return () =>
        recordLanding(release, { event: "preview_complete" }, session);
  },
};

window.addEventListener("storage", (event) => {
  if (event.key === landingConsentKey || event.key === null)
    setLandingConsent(event.newValue === "yes");
  if (event.key === metaConsentKey || event.key === null) {
    if (consent && event.newValue !== "yes") withdrawals++;
    consent = !globalPrivacyControl && event.newValue === "yes";
    if (consent) trackPageViews();
    else {
      revokeMeta();
      if (contexts.length) void api("revoke-measurement", { tokens: contexts });
    }
  }
});
