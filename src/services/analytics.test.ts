import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { releases } from "../data/content";
import { api } from "./api";

const runtime = vi.hoisted(() => ({
  api: "https://analytics.example.test",
  isProductionSite: true,
  pixelId: "377343805203301",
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
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({})));
  localStorage.clear();
  sessionStorage.clear();
  delete window.fbq;
  delete window._fbq;
  runtime.isProductionSite = true;
  runtime.pixelConfigured = true;
  analytics = (await import("./analytics")).analytics;
});

afterEach(() => {
  vi.unstubAllGlobals();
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
  ]);
  const script = sdk();
  visit("/music/cafe", "?utm_content=creative", "", "es");
  visit("/music/cafe", "", "#release-signup", "es");
  visit("/music/cafe", "", "#release-signup", "es");
  expect(sdk()).toBe(script);
  expect(queuedEvents()).toEqual(["PageView"]);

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
  ).toEqual(["PageView"]);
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
  expect(queuedEvents()).toEqual(["PageView"]);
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
  expect(queuedEvents()).toEqual(["PageView"]);
  script?.dispatchEvent(new Event("error"));
  expect(queued()).toEqual([]);
  expect(analytics.track("MusicPreviewStarted")).toBe(false);
  expect(() => analytics.trackStreaming(cafe, "spotify")).not.toThrow();
});

it("records consented release events using sanitized tab-entry attribution independently of Pixel consent", async () => {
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
  expect(queuedEvents()).toEqual(["PageView", "ViewContent", "SpotifyClick"]);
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

it("optimizes only outbound taps, linking one landing click to two distinct Pixel events", async () => {
  const release = releases.find(({ slug }) => slug === "12-uvas")!;
  const pathname = "/music/12-uvas";
  history.replaceState(null, "", pathname);
  analytics.observePage(
    {
      pathname,
      search:
        "?utm_source=intellijend&utm_medium=paid_social&utm_campaign=12_uvas_nye_2027",
      hash: "",
    },
    release,
    "es",
  );
  analytics.setLandingConsent(true);
  await analytics.setConsent(true);
  analytics.previewStarted(release, pathname, "es")?.();
  for (const name of ["InitiateCheckout", "Purchase", "Lead"] as const)
    analytics.track(name);
  expect(queuedEvents()).not.toContain("ViewContent");
  for (const [platform, custom] of [
    ["spotify", "SpotifyClick"],
    ["appleMusic", "AppleMusicClick"],
    ["youtube", "YouTubeMusicClick"],
    ["amazonMusic", "AmazonMusicClick"],
    ["tidal", "TidalClick"],
  ] as const) {
    analytics.trackStreaming(release, platform);
    const payload = vi.mocked(api).mock.calls.at(-1)![1] as { eventId: string };
    expect(payload).toMatchObject({
      event: "streaming_click",
      platform,
      attribution: { utm_campaign: "12_uvas_nye_2027" },
    });
    const details = expect.objectContaining({
      platform,
      content_ids: ["12-uvas"],
      language: "es",
    });
    const request = vi.mocked(fetch).mock.calls.at(-1)![1]!;
    expect(JSON.parse(String(request.body))).toMatchObject({
      eventId: payload.eventId,
      platform,
      measurement: "explicit",
    });
    expect(queued().slice(-2)).toEqual([
      ["track", "ViewContent", details, { eventID: payload.eventId }],
      [
        "trackCustom",
        custom,
        details,
        { eventID: payload.eventId + ":" + platform },
      ],
    ]);
  }
  expect(api).toHaveBeenCalledTimes(8);
  expect(queuedEvents().filter((name) => name === "ViewContent")).toHaveLength(
    5,
  );
  await analytics.setConsent(false);
  analytics.trackStreaming(release, "spotify");
  expect(queuedEvents()).toEqual([]);
  expect(api).toHaveBeenCalledTimes(9);
});

it("keeps Meta off under GPC even with a saved grant or allow-all", async () => {
  vi.resetModules();
  localStorage.setItem("jona:measurement", "yes");
  Object.defineProperty(navigator, "globalPrivacyControl", {
    configurable: true,
    value: true,
  });
  try {
    analytics = (await import("./analytics")).analytics;
    visit("/music/cafe");
    expect(analytics.measurementGrant()).toBeUndefined();
    await analytics.setConsent(true);
    analytics.setLandingConsent(true);
    analytics.trackStreaming(cafe, "spotify");
    expect(api).toHaveBeenCalledTimes(2);
    expect(sdk()).toBeNull();
    expect(analytics.allowed()).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(2);
    for (const [, init] of vi.mocked(fetch).mock.calls) {
      const body = JSON.parse(String(init?.body));
      expect(body.aggregate).toBe(true);
      expect(body.measurement).toBeUndefined();
    }
  } finally {
    Reflect.deleteProperty(navigator, "globalPrivacyControl");
  }
});

it("persists sanitized campaign context only with analytics permission", async () => {
  const { attribution } = await import("./attribution");
  const key = "jona:attribution:v1";
  history.replaceState(
    null,
    "",
    "/music/12-uvas?utm_source=intellijend&utm_medium=paid_social&utm_campaign=12_uvas_nye_2027&fbclid=private",
  );
  attribution();
  history.replaceState(null, "", "/music/12-uvas");
  expect(localStorage.getItem(key)).toBeNull();
  analytics.setLandingConsent(true);
  expect(JSON.parse(localStorage.getItem(key)!).first).toMatchObject({
    utm_source: "intellijend",
    utm_medium: "paid_social",
    utm_campaign: "12_uvas_nye_2027",
  });
  expect(localStorage.getItem(key)).not.toContain("private");
  analytics.setLandingConsent(false);
  expect(localStorage.getItem(key)).toBeNull();
});

it("counts approved activity without session IDs or advertising, including repeated clicks", async () => {
  const send = vi
    .fn()
    .mockResolvedValue(Response.json({ aggregate: true, streamingAds: false }));
  vi.stubGlobal("fetch", send);
  try {
    visit("/music/cafe", "?utm_source=ig&utm_medium=paid&fbclid=private");
    await analytics.loadPolicy();
    await analytics.setConsent(false);
    visit("/music/cafe");
    analytics.trackStreaming(cafe, "spotify");
    analytics.trackStreaming(cafe, "spotify");
    const finish = analytics.previewStarted(cafe, "/music/cafe", "en");
    finish?.();
    finish?.();
    expect(
      send.mock.calls.slice(1).map(([, init]) => JSON.parse(init.body)),
    ).toEqual(
      [
        "release_view",
        "streaming_click",
        "streaming_click",
        "preview_start",
        "preview_complete",
      ].map((event) => ({
        aggregate: true,
        event,
        releaseId: "cafe",
        group: "instagram_paid",
        ...(event === "streaming_click" && { platform: "spotify" }),
      })),
    );
    expect(sdk()).toBeNull();
    expect(sessionStorage).toHaveLength(0);
    analytics.setLandingConsent(false);
    analytics.trackStreaming(cafe, "tidal");
    expect(send).toHaveBeenCalledTimes(6);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("applies automatic streaming permission only to future eligible clicks without granting site-wide consent", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation(async () =>
      Response.json({
        streamingAds: "signed-policy",
        expires: Date.now() + 1800000,
      }),
    ),
  );
  try {
    visit("/music/cafe");
    analytics.trackStreaming(cafe, "spotify");
    await analytics.loadPolicy();
    expect(window.fbq).toBeUndefined();
    expect(analytics.measurementGrant()).toBeUndefined();
    analytics.trackStreaming(cafe, "tidal");
    expect(queuedEvents()).toEqual(["ViewContent", "TidalClick"]);
    expect(queued().some(([method]) => method === "consent")).toBe(false);
    expect(localStorage.getItem("jona:measurement")).toBeNull();
    const request = vi.mocked(fetch).mock.calls.at(-1)![1]!;
    expect(JSON.parse(String(request.body)).measurement).toBe("signed-policy");
    await analytics.setConsent(false);
    expect(request.signal?.aborted).toBe(true);
    await analytics.loadPolicy();
    analytics.trackStreaming(cafe, "spotify");
    expect(queuedEvents()).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("preserves campaign counts across a blocked Pixel and keeps automatic ads independent of failed counters", async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        aggregate: true,
        streamingAds: "signed-policy",
        expires: Date.now() + 1800000,
      }),
    )
    .mockRejectedValue(new Error("offline"));
  vi.stubGlobal("fetch", send);
  const release = releases.find(({ slug }) => slug === "12-uvas")!;
  const pathname = "/music/12-uvas";
  history.replaceState(null, "", pathname);
  analytics.observePage(
    {
      pathname,
      search:
        "?utm_source=intellijend&utm_medium=paid_social&utm_campaign=12_uvas_nye_2027&fbclid=private",
      hash: "",
    },
    release,
    "es",
  );
  await analytics.loadPolicy();
  analytics.trackStreaming(release, "spotify");
  expect(queuedEvents()).toEqual(["ViewContent", "SpotifyClick"]);
  sdk()?.dispatchEvent(new Event("error"));
  for (const platform of [
    "appleMusic",
    "amazonMusic",
    "youtube",
    "tidal",
  ] as const)
    analytics.trackStreaming(release, platform);
  expect(send).toHaveBeenCalledTimes(12);
  for (const [, init] of send.mock.calls.slice(1)) {
    expect(init).toMatchObject({
      keepalive: true,
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
    const body = JSON.parse(init.body);
    if (body.measurement) {
      expect(body.measurement).toBe("signed-policy");
      expect(body.group).toBeUndefined();
      continue;
    }
    expect(body).toMatchObject({
      releaseId: "12-uvas",
      group: "12_uvas_nye_2027",
    });
    expect(init.body).not.toContain("private");
  }
  expect(api).not.toHaveBeenCalled();
  expect(localStorage).toHaveLength(0);
  expect(sessionStorage).toHaveLength(0);
});

it("keeps a previously rejected visitor opted out when regional defaults arrive", async () => {
  localStorage.setItem("jona:measurement", "no");
  vi.resetModules();
  analytics = (await import("./analytics")).analytics;
  const send = vi.fn().mockResolvedValue(
    Response.json({
      streamingAds: "signed-policy",
      expires: Date.now() + 1800000,
      aggregate: true,
    }),
  );
  vi.stubGlobal("fetch", send);
  visit("/music/cafe");
  await analytics.loadPolicy();
  analytics.trackStreaming(cafe, "appleMusic");
  expect(send).toHaveBeenCalledTimes(3);
  expect(sdk()).toBeNull();
  expect(localStorage.getItem("jona:measurement")).toBe("no");
});

it("fails closed for unreadable preferences without breaking explicit document choices", async () => {
  vi.resetModules();
  const blocked = vi
    .spyOn(Storage.prototype, "getItem")
    .mockImplementation(() => {
      throw new Error("restricted");
    });
  try {
    analytics = (await import("./analytics")).analytics;
    visit("/music/cafe");
    await analytics.loadPolicy();
    analytics.trackStreaming(cafe, "spotify");
    expect(fetch).not.toHaveBeenCalled();
    expect(sdk()).toBeNull();
    analytics.setLandingConsent(false, true);
    analytics.trackStreaming(cafe, "spotify");
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(api).not.toHaveBeenCalled();
  } finally {
    blocked.mockRestore();
  }
});

it("uses a head-started policy for the first tap without a second request", async () => {
  vi.stubGlobal(
    "releasePolicy",
    Promise.resolve(
      Response.json({
        streamingAds: "signed-policy",
        expires: Date.now() + 1800000,
      }),
    ),
  );
  const id = "aa00-bb11_cc22-dd33_ee44-ff55";
  visit("/music/cafe", "?fbclid=" + id);
  await analytics.loadPolicy();
  expect(fetch).not.toHaveBeenCalled();
  expect(location.search).toBe("");
  expect(sdk()).toBeNull();
  analytics.trackStreaming(cafe, "spotify");
  expect(location.search).toBe("?fbclid=" + id);
  expect(queuedEvents()).toEqual(["ViewContent", "SpotifyClick"]);
});

it("reuses the ad request after a 503 and cancels pending retries on withdrawal", async () => {
  visit("/music/cafe");
  await analytics.setConsent(true);
  const send = vi.mocked(fetch);
  send.mockResolvedValueOnce(new Response(null, { status: 503 }));
  analytics.trackStreaming(cafe, "spotify");
  await Promise.resolve();
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1][1]?.body).toBe(send.mock.calls[0][1]?.body);
  send.mockRejectedValueOnce(new Error("offline"));
  analytics.trackStreaming(cafe, "appleMusic");
  await analytics.setConsent(false);
  expect(send.mock.calls[2][1]?.signal?.aborted).toBe(true);
  analytics.trackStreaming(cafe, "tidal");
  expect(send).toHaveBeenCalledTimes(3);
});
