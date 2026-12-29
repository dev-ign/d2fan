// Exact, reviewed subdivisions only. Never return the visitor's location.
export function GET(request: Request) {
  const country = request.headers.get("x-vercel-ip-country");
  const subdivision = request.headers.get("x-vercel-ip-country-region");
  const approved = (list?: string) =>
    process.env.VERCEL_ENV === "production" &&
    !!country &&
    /^[A-Z]{2}$/.test(country) &&
    !!subdivision &&
    /^[A-Z0-9]{1,3}$/.test(subdivision) &&
    !!list?.split(",").includes(country + "-" + subdivision);
  return Response.json(
    {
      aggregate: approved(process.env.AGGREGATE_REGIONS),
      streamingAds:
        request.headers.get("sec-gpc") !== "1" &&
        approved(process.env.STREAMING_AD_REGIONS),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
