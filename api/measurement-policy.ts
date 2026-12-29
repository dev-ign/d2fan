import { signToken } from "../supabase/functions/_shared/security.js";

// A country entry covers all subdivisions only after country-wide review.
// Exact entries remain available where rules differ. Never return location.
export async function GET(request: Request) {
  const country = request.headers.get("x-vercel-ip-country");
  const region = request.headers.get("x-vercel-ip-country-region");
  const approved = (list?: string) =>
    process.env.VERCEL_ENV === "production" &&
    !!country &&
    /^[A-Z]{2}$/.test(country) &&
    !!list
      ?.split(",")
      .some(
        (entry) =>
          entry.trim() === country ||
          (!!region &&
            /^[A-Z0-9]{1,3}$/.test(region) &&
            entry.trim() === country + "-" + region),
      );
  const key = process.env.STREAMING_POLICY_SECRET;
  const iat = Math.floor(Date.now() / 1000);
  // Short-lived, shared by all eligible requests in this second. No visitor identifier.
  const streamingAds =
    request.headers.get("sec-gpc") !== "1" &&
    approved(process.env.STREAMING_AD_REGIONS) &&
    key &&
    key.length >= 32
      ? await signToken(
          {
            scope: "streaming",
            artist: "jona-ferreira",
            sub: "release_page",
            iat,
            exp: iat + 1800,
          },
          key,
        )
      : false;
  return Response.json(
    {
      aggregate: approved(process.env.AGGREGATE_REGIONS),
      streamingAds,
      expires: streamingAds ? (iat + 1800) * 1000 : undefined,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
