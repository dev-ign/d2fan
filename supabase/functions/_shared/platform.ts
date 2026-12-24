import { createClient } from "npm:@supabase/supabase-js@2.118.0";
import catalog from "../../shared/catalog.json" with { type: "json" };
import { musicItem } from "../../shared/release-commerce.ts";
import { signToken, verifyToken, digest } from "./security.ts";
import type { Claims } from "./security.ts";
export { catalog, digest };
export function env(name: string): string {
  const v = Deno.env.get(name);
  if (!v) throw new Error("not_configured");
  return v;
}
export function db() {
  return createClient(
    env("SUPABASE_URL"),
    Deno.env.get("SB_SECRET_KEY") || env("SUPABASE_SERVICE_ROLE_KEY"),
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}
export function site() {
  return new URL(env("PUBLIC_SITE_URL")).origin;
}
export async function token(
  scope: Claims["scope"],
  sub: string,
  seconds: number,
  issued = Math.floor(Date.now() / 1000),
  actionId?: string,
) {
  return signToken(
    {
      scope,
      actionId,
      sub,
      artist: catalog.artistId,
      iat: issued,
      exp: issued + seconds,
    },
    env("ACCESS_TOKEN_SECRET"),
  );
}
export function verify(value: unknown, scope: Claims["scope"]) {
  return verifyToken(
    value,
    scope,
    catalog.artistId,
    env("ACCESS_TOKEN_SECRET"),
  );
}
export async function rpc<T>(
  name: string,
  args: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await db().rpc(name, args);
  if (error) {
    // The capture RPCs raise this fixed exception before writing on a
    // conflicting replay. P0001 alone is generic.
    if (
      (name === "capture_fan" ||
        name === "capture_fan_with_reward" ||
        name === "capture_measured_fan") &&
      error.code === "P0001" &&
      error.message === "request_conflict"
    )
      throw new Error("request_conflict");
    throw new Error("database_unavailable");
  }
  return data as T;
}
type FileSigningFailureCategory =
  | "missing_configuration"
  | "malformed_json"
  | "missing_mapping"
  | "missing_storage_object"
  | "insufficient_permissions"
  | "storage_api_failure";

export class FileSigningError extends Error {
  constructor(
    readonly category: FileSigningFailureCategory,
    code = "content_unavailable",
  ) {
    // Preserve public operational codes; never retain provider errors or secrets.
    super(code);
  }
}

function storageSigningError(error: unknown): FileSigningError {
  if (error && typeof error === "object") {
    const details = error as Record<string, unknown>;
    const code = details.code ?? details.error;
    const status = Number(details.statusCode ?? details.status);
    if (
      status === 401 ||
      status === 403 ||
      ["AccessDenied", "InvalidJWT", "unauthorized"].includes(String(code))
    )
      return new FileSigningError("insufficient_permissions");
    if (code === "NoSuchBucket")
      return new FileSigningError("missing_configuration");
    // Legacy Storage can report an absent object with HTTP 400. Do not treat
    // every 404 as a missing object: it could be a bucket or gateway failure.
    if (code === "NoSuchKey" || details.message === "Object not found")
      return new FileSigningError("missing_storage_object");
  }
  return new FileSigningError("storage_api_failure");
}

function privatePath(slug: string) {
  const raw = Deno.env.get("PRIVATE_FILE_PATHS");
  if (!raw)
    throw new FileSigningError(
      "missing_configuration",
      "content_not_configured",
    );
  let paths: unknown;
  try {
    paths = JSON.parse(raw);
  } catch {
    throw new FileSigningError("malformed_json");
  }
  if (
    !paths ||
    typeof paths !== "object" ||
    Array.isArray(paths) ||
    !Object.hasOwn(paths, slug) ||
    typeof (paths as Record<string, unknown>)[slug] !== "string" ||
    !(paths as Record<string, string>)[slug].trim()
  )
    throw new FileSigningError("missing_mapping", "content_not_configured");
  return (paths as Record<string, string>)[slug];
}
export async function signedFile(slug: string) {
  return signPrivateObject(privatePath(slug));
}

// Require an explicit private mapping and a distinct, canonical file per song.
// Preflight never issues a bearer URL.
export async function musicPath(item: string) {
  const song = musicItem(item);
  if (!song) throw new Error("content_unavailable");
  const path = privatePath(item);
  if (path !== `music/${item}.${song.format.toLowerCase()}`)
    throw new Error("content_unavailable");
  const storage = db().storage;
  const bucket = await storage.getBucket("vault-private");
  if (bucket.error || bucket.data?.public !== false)
    throw new Error("content_unavailable");
  const { data, error } = await storage.from("vault-private").info(path);
  if (
    error ||
    data?.name !== path ||
    data.bucketId !== "vault-private" ||
    data.contentType !== (song.format === "WAV" ? "audio/wav" : "audio/mpeg") ||
    typeof data.size !== "number" ||
    !Number.isSafeInteger(data.size) ||
    data.size <= 0 ||
    (song.format === "WAV" && (data.size <= 44 || data.size !== song.bytes))
  )
    throw new Error("content_unavailable");
  return path;
}

// Callers must supply a private object path from server configuration or an allowlist.
export async function signPrivateObject(path: string) {
  let client: ReturnType<typeof db>;
  try {
    client = db();
  } catch (error) {
    throw new FileSigningError(
      "missing_configuration",
      error instanceof Error && error.message === "not_configured"
        ? "not_configured"
        : "content_unavailable",
    );
  }
  let result;
  try {
    result = await client.storage
      .from("vault-private")
      .createSignedUrl(path, 300, {
        download: true,
      });
  } catch (error) {
    throw storageSigningError(error);
  }
  const { data, error } = result;
  if (error) throw storageSigningError(error);
  if (!data?.signedUrl) throw new FileSigningError("storage_api_failure");
  return data.signedUrl;
}
export async function limited(req: Request, endpoint: string, limit = 20) {
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  // Deployment ingress must overwrite x-forwarded-for; never persist raw IPs.
  const key = await digest(`${env("RATE_LIMIT_SALT")}:${endpoint}:${ip}`);
  if (!(await rpc<boolean>("check_rate", { p_key: key, p_limit: limit })))
    throw new Error("rate_limited");
}
export async function contactLimit(email: string, endpoint: string) {
  const hash = await digest(`${env("RATE_LIMIT_SALT")}:${email}`);
  if (
    !(await rpc<boolean>("check_rate", {
      p_key: `${endpoint}:${hash}`,
      p_limit: 3,
    }))
  )
    throw new Error("rate_limited");
}
const messages: Record<string, string> = {
  commerce_disabled: "Payments are currently unavailable.",
  payment_configuration:
    "Checkout is unavailable while payment configuration is reviewed.",
  email_configuration:
    "Email delivery is blocked by incomplete configuration. Check the listed setting names; no email was sent.",
  unauthorized:
    "This link has expired or is invalid. Request a new access email.",
  invalid_email: "Enter a valid email address.",
  invalid_request: "Check your details and try again.",
  invalid_amount: "Choose an amount from $5 to $1,000.",
  unavailable_item: "This item is not available yet.",
  rate_limited: "Please wait a minute before trying again.",
  not_configured: "This connection is not ready yet. Please try again later.",
  content_not_configured:
    "Your capture was saved. The exclusive is still being prepared.",
  request_conflict: "This request changed. Please start a new checkout.",
};
export function endpoint(
  handler: (req: Request, body: Record<string, unknown>) => Promise<unknown>,
  options: { worker?: boolean | "meta" } = {},
) {
  return async (req: Request) => {
    const origin = req.headers.get("origin");
    const allowed = (Deno.env.get("ALLOWED_ORIGINS") || "").split(",");
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "Access-Control-Allow-Headers": "content-type,apikey",
      "Access-Control-Allow-Methods": "POST,OPTIONS",
    };
    if (origin && allowed.includes(origin)) {
      headers["Access-Control-Allow-Origin"] = origin;
      headers.Vary = "Origin";
    }
    const respond = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), { status, headers });
    if (!options.worker && (!origin || !allowed.includes(origin)))
      return respond(
        {
          success: false,
          error: {
            code: "forbidden",
            message: "Request not permitted.",
            retryable: false,
          },
        },
        403,
      );
    if (req.method === "OPTIONS")
      return new Response(null, { status: 204, headers });
    if (req.method !== "POST")
      return respond(
        {
          success: false,
          error: { code: "method", message: "Use POST.", retryable: false },
        },
        405,
      );
    try {
      if (options.worker) {
        if (
          req.headers.get("authorization") !==
          `Bearer ${env(options.worker === "meta" ? "META_SCHEDULER_SECRET" : "SCHEDULER_SECRET")}`
        )
          throw new Error("unauthorized");
      } else await limited(req, new URL(req.url).pathname);
      const raw = await req.text();
      if (raw.length > 12000) throw new Error("invalid_request");
      const body = JSON.parse(raw) as Record<string, unknown>;
      if (!body || Array.isArray(body) || typeof body !== "object")
        throw new Error("invalid_request");
      return respond({ success: true, data: await handler(req, body) });
    } catch (error) {
      const code = error instanceof Error ? error.message : "unavailable";
      // Operational codes only: no contact data, provider bodies, or tokens in logs.
      if (!messages[code])
        console.error("operation_failed", new URL(req.url).pathname);
      return respond(
        {
          success: false,
          error: {
            code: messages[code] ? code : "unavailable",
            message:
              messages[code] ||
              "Could not complete this request. Please try again.",
            configurationFields:
              code === "email_configuration" &&
              error &&
              typeof error === "object" &&
              "fields" in error
                ? (error as { fields: string[] }).fields
                : undefined,
            retryable: ![
              "commerce_disabled",
              "payment_configuration",
              "email_configuration",
              "unauthorized",
              "invalid_request",
              "invalid_email",
              "invalid_amount",
              "unavailable_item",
            ].includes(code),
          },
        },
        [
          "email_configuration",
          "commerce_disabled",
          "payment_configuration",
        ].includes(code)
          ? 503
          : code === "unauthorized"
            ? 401
            : code === "rate_limited"
              ? 429
              : messages[code]
                ? 400
                : 503,
      );
    }
  };
}
export async function enqueue(
  fanId: string,
  kind: string,
  dedupe: string,
  payload: object = {},
) {
  const { error } = await db().from("delivery_jobs").upsert(
    {
      artist_id: catalog.artistId,
      fan_id: fanId,
      kind,
      dedupe_key: dedupe,
      payload,
    },
    { onConflict: "dedupe_key", ignoreDuplicates: true },
  );
  if (error) throw new Error("database_unavailable");
}
