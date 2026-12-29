import { uuid } from "../../shared/validation.ts";
import { verifyToken } from "./security.ts";
import { catalog, env, site, rpc, digest } from "./platform.ts";

export function validUserAgent(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 1024 &&
    /^[!-~][ -~]*$/.test(value) &&
    /[a-z0-9]/i.test(value)
  );
}

export function websiteContext(req: Request, release: unknown) {
  const userAgent = req.headers.get("user-agent");
  if (!validUserAgent(userAgent)) return null;
  return {
    userAgent,
    ...(typeof release === "string" &&
    Object.hasOwn(catalog.releaseCampaigns, release)
      ? { release }
      : {}),
  };
}

// Anonymous streaming clicks have no fan record. Keep them out of the fan job queue.
export async function streamConversion(
  req: Request,
  b: Record<string, unknown>,
) {
  const context = websiteContext(req, b.releaseId);
  const { eventId, language, placement, platform, clickId, measurement } = b;
  if (
    !context?.release ||
    !uuid(eventId) ||
    b.event !== "streaming_click" ||
    req.headers.get("sec-gpc") === "1" ||
    /bot|crawler|spider|headless/i.test(context.userAgent) ||
    (language !== "es" && language !== "en") ||
    (placement !== "release_page" && placement !== "home") ||
    (clickId !== undefined &&
      (typeof clickId !== "string" ||
        !/^[a-z0-9_-]{24,500}$/i.test(clickId))) ||
    Object.keys(b).some(
      (k) =>
        ![
          "event",
          "eventId",
          "releaseId",
          "language",
          "placement",
          "platform",
          "clickId",
          "measurement",
        ].includes(k),
    )
  )
    throw new Error("invalid_request");
  if (measurement !== "explicit") {
    const policy = await verifyToken(
      measurement,
      "streaming",
      catalog.artistId,
      env("STREAMING_POLICY_SECRET"),
    );
    if (placement !== "release_page" || policy.sub !== placement)
      throw new Error("unauthorized");
  }
  const pixel = env("META_PIXEL_ID"),
    version = env("META_API_VERSION");
  const test_event_code = Deno.env.get("META_TEST_EVENT_CODE") || undefined;
  const origin = site();
  if (
    pixel !== "377343805203301" ||
    !/^v\d+\.\d+$/.test(version) ||
    (origin !== "https://jonaferreira.com" && !test_event_code)
  )
    throw new Error("not_configured");
  const access_token = env("META_CAPI_ACCESS_TOKEN");
  // No verified ingress IP contract. Never pass caller-controlled proxy headers to Meta.
  const key = await digest(env("RATE_LIMIT_SALT") + ":stream:" + eventId);
  const now = Date.now();
  const release = context.release as keyof typeof catalog.releaseTitles;
  const body = JSON.stringify({
    access_token,
    test_event_code,
    data: [
      {
        event_name: "ViewContent",
        event_id: eventId,
        event_time: Math.floor(now / 1000),
        action_source: "website",
        event_source_url:
          placement === "home" ? origin + "/" : origin + "/music/" + release,
        user_data: {
          client_user_agent: context.userAgent,
          fbc: clickId ? "fb.1." + now + "." + clickId : undefined,
        },
        custom_data: {
          content_ids: [release],
          content_name: catalog.releaseTitles[release],
          content_category: "music_release",
          landing_page_id: release,
          release_slug: release,
          language,
          platform,
          placement,
        },
      },
    ],
  });
  const lease = await rpc<string>("streaming_delivery", { p_key: key });
  if (lease === "sent") return { duplicate: true };
  if (lease === "busy") throw new Error("delivery_pending");
  let sent = false;
  try {
    for (let attempt = 0; attempt < 2 && !req.signal.aborted; attempt++) {
      const response = await fetch(
        `https://graph.facebook.com/${version}/${pixel}/events`,
        {
          method: "POST",
          redirect: "error",
          headers: { "Content-Type": "application/json" },
          body,
          signal: AbortSignal.any([req.signal, AbortSignal.timeout(3500)]),
        },
      ).catch(() => null);
      if (response?.ok) {
        const result = await response.json().catch(() => null);
        if (result?.events_received === 1 && !result.error) {
          sent = true;
          return { accepted: true };
        }
      }
      if (response && response.status < 500 && response.status !== 408) break;
    }
    throw new Error("delivery_failed");
  } finally {
    const status = await rpc<string>("streaming_delivery", {
      p_key: key,
      p_lease: lease,
      p_sent: sent,
    });
    if (status !== "finished") console.error("streaming_lease_lost");
  }
}
