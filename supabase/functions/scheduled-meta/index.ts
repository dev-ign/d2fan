import {
  catalog,
  db,
  digest,
  endpoint,
  env,
  rpc,
  site,
} from "../_shared/platform.ts";

interface MetaJob {
  id: string;
  artist_id: string;
  fan_id: string;
  attempts: number;
  created_at: string;
  lease_until: string;
  payload: {
    event: string;
    eventId: string;
    amountMinor?: number;
    currency?: string;
  };
}

export const metaWorker = endpoint(
  async (_req, body) => {
    if (Object.keys(body).length) throw new Error("invalid_request");
    const version = env("META_API_VERSION"),
      pixel = env("META_PIXEL_ID"),
      access_token = env("META_CAPI_ACCESS_TOKEN"),
      origin = site();
    if (
      !/^v\d+\.\d+$/.test(version) ||
      !/^\d{8,20}$/.test(pixel) ||
      !origin.startsWith("https://")
    )
      throw new Error("not_configured");

    const client = db();
    const jobs = await rpc<MetaJob[]>("claim_jobs", {});
    const result = { sent: 0, skipped: 0, retry: 0, failed: 0, unresolved: 0 };
    for (const job of jobs) {
      let outcome: "sent" | "skipped" | "retry" | "failed" = "retry";
      try {
        const { data: fan, error } = await client
          .from("fans")
          .select("email_normalized")
          .eq("id", job.fan_id)
          .eq("artist_id", catalog.artistId)
          .single();
        if (error || !fan || job.artist_id !== catalog.artistId)
          throw new Error("database_unavailable");
        const data = {
          event_name: job.payload.event,
          event_id: job.payload.eventId,
          event_time: Math.floor(Date.parse(job.created_at) / 1000),
          action_source: "website",
          event_source_url: origin,
          user_data: { em: [await digest(fan.email_normalized)] },
          custom_data: {
            value:
              typeof job.payload.amountMinor === "number"
                ? job.payload.amountMinor / 100
                : undefined,
            currency: job.payload.currency,
          },
        };
        const allowed = await rpc<boolean>("meta_dispatch_allowed", {
          p_job: job.id,
          p_attempt: job.attempts,
        });
        // A false result can mean the lease expired during this batch.
        // Leave expired claims for recovery, never record a consent skip.
        const remaining = Date.parse(job.lease_until) - Date.now();
        if (!(remaining > 0)) {
          result.unresolved++;
          continue;
        }
        if (allowed !== true) outcome = "skipped";
        else if (remaining > 15_000) {
          const response = await fetch(
            `https://graph.facebook.com/${version}/${pixel}/events`,
            {
              method: "POST",
              redirect: "error",
              signal: AbortSignal.timeout(10_000),
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                access_token,
                test_event_code:
                  Deno.env.get("META_TEST_EVENT_CODE") || undefined,
                data: [data],
              }),
            },
          );
          const receipt = await response.json().catch(() => null);
          if (response.ok && receipt?.events_received === 1 && !receipt.error)
            outcome = "sent";
          else if (
            response.status >= 400 &&
            response.status < 500 &&
            ![408, 429].includes(response.status) &&
            receipt?.error?.is_transient !== true
          )
            outcome = "failed";
        }
      } catch {
        // Provider responses, network exceptions and contact details stay private.
        outcome = "retry";
      }
      if (outcome === "retry" && job.attempts >= 6) outcome = "failed";
      const { data, error } = await client
        .from("delivery_jobs")
        .update({
          status: outcome === "retry" ? "pending" : outcome,
          lease_until: null,
          last_error:
            outcome === "failed" || outcome === "retry"
              ? "delivery_failed"
              : null,
          ...(outcome === "sent" && {
            provider_id: "meta-accepted",
            sent_at: new Date().toISOString(),
          }),
          ...(outcome === "retry" && {
            available_at: new Date(
              Date.now() + 30_000 * 2 ** job.attempts,
            ).toISOString(),
          }),
        })
        .eq("id", job.id)
        .eq("kind", "meta")
        .eq("status", "processing")
        .eq("attempts", job.attempts)
        .gt("lease_until", "now")
        .select("id");
      if (error) throw new Error("database_unavailable");
      result[data?.length ? outcome : "unresolved"]++;
    }
    return result;
  },
  { worker: "meta" },
);

if (import.meta.main) Deno.serve(metaWorker);
