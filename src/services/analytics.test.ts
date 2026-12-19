import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { releases } from "../data/content";
import { api } from "./api";

const runtime = vi.hoisted(() => ({
  api: "https://analytics.example.test",
  isProductionSite: true,
  pixelId: "123456789",
  pixelConfigured: true,
}));
vi.mock("../config/runtime", () => ({ runtime }));
vi.mock("./api", () => ({ api: vi.fn() }));

let analytics: typeof import("./analytics").analytics;
const cafe = releases.find(({ slug }) => slug === "cafe")!;
const sdk = () => document.head.querySelector('script[src*="fbevents.js"]');

function visit(pathname: string, search = "", hash = "", language = "en") {
  history.replaceState(null, "", pathname + hash);
  analytics.observePage(
    { pathname, search, hash },
    pathname === "/music/cafe" ? cafe : undefined,
    language,
  );
}

const queued = () =>
  (window.fbq?.queue ?? []).map((entry) => Array.from(entry));
const queuedEvents = () =>
  queued()
    .filter(([method]) => method === "track" || method === "trackCustom")
    .map(([, event]) => event);

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  delete window.fbq;
  delete window._fbq;
  runtime.isProductionSite = true;
  runtime.pixelConfigured = true;
  analytics = (await import("./analytics")).analytics;
});

afterEach(() => {
  sdk()?.remove();
  history.replaceState(null, "", "/");
});

it("loads one asynchronous Pixel after Meta consent and deduplicates release views", async () => {
  const clickId = "aa00-bb11_cc22-dd33_ee44-ff55";
  visit(
    "/music/cafe",
    `?utm_source=instagram&email=private%40example.com&fbclid=${clickId}`,
  );
  expect(sdk()).toBeNull();
  expect(window.fbq).toBeUndefined();
  expect(location.search).toBe("");
  expect(api).not.toHaveBeenCalled();

  await analytics.setConsent(true);
  expect(sdk()).toHaveProperty("async", true);
  expect(window.fbq?.disablePushState).toBe(true);
  expect(location.search).toBe(`?fbclid=${clickId}`);
  expect(Object.prototype.toString.call(window.fbq?.queue[0])).toBe(
    "[object Arguments]",
  );
  expect(queued()).toEqual([
    ["consent", "grant"],
    ["set", "autoConfig", false, runtime.pixelId],
    ["init", runtime.pixelId],
    [
      "track",
      "PageView",
      expect.objectContaining({ release_slug: "cafe" }),
      { eventID: expect.any(String) },
    ],
    [
      "track",
      "ViewContent",
      expect.objectContaining({ content_ids: ["cafe"], content_name: "Café" }),
      { eventID: expect.any(String) },
    ],
  ]);
  const script = sdk();
  visit("/music/cafe", "?utm_content=creative", "", "es");
  visit("/music/cafe", "", "#release-signup", "es");
  visit("/music/cafe", "", "#release-signup", "es");
  expect(sdk()).toBe(script);
  expect(queuedEvents()).toEqual(["PageView", "ViewContent"]);

  // Simulate an already-loaded SDK to examine commands sent on later routes.
  const calls = vi.fn();
  window.fbq!.callMethod = calls;
  visit("/");
  expect(calls.mock.calls.map(([method, event]) => [method, event])).toEqual([
    ["track", "PageView"],
  ]);
  expect(
    analytics.track(
      "Lead",
      { email: "private@example.com", language: "es" },
      "capture:existing-event",
    ),
  ).toBe(true);
  expect(calls).toHaveBeenLastCalledWith(
    "track",
    "Lead",
    { language: "es" },
    { eventID: "capture:existing-event" },
  );
  visit("/studio/landing-pages");
  expect(calls).toHaveBeenLastCalledWith("consent", "revoke");
  expect(analytics.track("FanSignupStarted")).toBe(false);
  expect(api).not.toHaveBeenCalled();
});

it("initializes the configured pixel when the Meta SDK is already present but unregistered", async () => {
  const handle = vi.fn();
  window.fbq = Object.assign(handle, {
    callMethod: handle,
    getState: () => ({ pixels: [] }),
    queue: [],
    loaded: true,
    version: "2.0",
    disablePushState: false,
  });
  visit("/music/cafe");
  await analytics.setConsent(true);
  visit("/music/cafe", "", "", "es");
  expect(sdk()).toBeNull();
  expect(handle.mock.calls.slice(0, 3)).toEqual([
    ["consent", "grant"],
    ["set", "autoConfig", false, runtime.pixelId],
    ["init", runtime.pixelId],
  ]);
  expect(
    handle.mock.calls.filter(([command]) => command === "init"),
  ).toHaveLength(1);
  expect(
    handle.mock.calls
      .filter(([command]) => command === "track")
      .map(([, event]) => event),
  ).toEqual(["PageView", "ViewContent"]);
});

it("blocks private fragments, missing Pixel configuration and preview environments", async () => {
  visit("/music/cafe", "", "#confirm=private-token");
  await analytics.setConsent(true);
  expect(analytics.track("FanSignupStarted")).toBe(false);
  expect(sdk()).toBeNull();

  runtime.pixelConfigured = false;
  visit("/music/cafe");
  expect(sdk()).toBeNull();

  runtime.pixelConfigured = true;
  runtime.isProductionSite = false;
  visit("/");
  visit("/music/cafe");
  analytics.setLandingConsent(true);
  analytics.trackStreaming(cafe, "spotify");
  expect(sdk()).toBeNull();
  expect(api).not.toHaveBeenCalled();
});

it("withdraws Meta consent and drops unsent Pixel events without interrupting listening", async () => {
  visit("/music/cafe", "?fbclid=aa00-bb11_cc22-dd33_ee44-ff55");
  await analytics.setConsent(true);
  const script = sdk();
  expect(queuedEvents()).toEqual(["PageView", "ViewContent"]);
  await analytics.setConsent(false);
  expect(queuedEvents()).toEqual([]);
  expect(queued()).toEqual([["consent", "revoke"]]);
  expect(location.search).toBe("");
  expect(analytics.track("MusicPreviewStarted")).toBe(false);

  await analytics.setConsent(true);
  expect(sdk()).toBe(script);
  expect(queued().slice(0, 4)).toEqual([
    ["consent", "revoke"],
    ["consent", "grant"],
    ["set", "autoConfig", false, runtime.pixelId],
    ["init", runtime.pixelId],
  ]);
  expect(queuedEvents()).toEqual(["PageView", "ViewContent"]);
  script?.dispatchEvent(new Event("error"));
  expect(queued()).toEqual([]);
  expect(analytics.track("MusicPreviewStarted")).toBe(false);
  expect(() => analytics.trackStreaming(cafe, "spotify")).not.toThrow();
});

it("records consented release events using sanitized tab-entry attribution with no streaming Pixel event", async () => {
  visit(
    "/music/cafe",
    "?utm_source=instagram&utm_campaign=cafe_launch&utm_id=1234567890123456&utm_content=someone%40example.com&access=private",
  );
  analytics.trackStreaming(cafe, "spotify");
  expect(api).not.toHaveBeenCalled();
  expect(sessionStorage).toHaveLength(0);

  analytics.setLandingConsent(true);
  visit("/music/cafe", "?utm_source=second", "", "es");
  analytics.trackStreaming(cafe, "spotify");
  const completion = analytics.previewStarted(cafe, "/music/cafe", "es");
  completion?.();
  expect(sdk()).toBeNull();
  const calls = vi.mocked(api).mock.calls;
  const payloads = calls.map(([, details]) => details);
  const sessionId = expect.any(String);
  expect(payloads).toMatchObject([
    { event: "release_view" },
    { event: "streaming_click", platform: "spotify" },
    { event: "preview_start" },
    { event: "preview_complete" },
  ]);
  for (const [endpoint, payload, origin, options] of calls) {
    expect(endpoint).toBe("analytics-event");
    expect(origin).toBe(runtime.api);
    expect(options).toEqual({ keepalive: true });
    expect(payload).toMatchObject({
      consent: true,
      eventId: expect.any(String),
      releaseId: "cafe",
      sessionId,
      attribution: {
        utm_source: "instagram",
        utm_campaign: "cafe_launch",
        utm_id: "1234567890123456",
      },
    });
    expect(payload).not.toHaveProperty("attribution.utm_content");
    expect(payload).not.toHaveProperty("attribution.access");
  }
  expect(
    new Set(
      payloads.map((payload) => (payload as { sessionId: string }).sessionId),
    ).size,
  ).toBe(1);

  await analytics.setConsent(true);
  analytics.trackStreaming(cafe, "spotify");
  expect(queuedEvents()).toEqual(["PageView", "ViewContent"]);
  analytics.setLandingConsent(false);
  analytics.trackStreaming(cafe, "appleMusic");
  completion?.();
  expect(api).toHaveBeenCalledTimes(5);
  expect(sessionStorage).toHaveLength(0);
});

it("cancels a late measurement token when consent was withdrawn during capture", async () => {
  await analytics.setConsent(true);
  const grant = analytics.measurementGrant();
  await analytics.setConsent(false);
  await analytics.setConsent(true);
  expect(analytics.remember("late-token", grant)).toBe(false);
  expect(analytics.remember("new-token", analytics.measurementGrant())).toBe(
    true,
  );
  expect(api).toHaveBeenCalledWith(
    "revoke-measurement",
    { tokens: ["late-token"] },
    runtime.api,
    { keepalive: true },
  );
});
