import { expect, it, vi } from "vitest";
import { GET } from "../../api/measurement-policy";
it("requires exact production regions and keeps automatic permissions separate", async () => {
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("AGGREGATE_REGIONS", "XX-A,XX-B");
  vi.stubEnv("STREAMING_AD_REGIONS", "XX-B");
  const policy = async (region: string, gpc = "0") => {
    const result = GET(
      new Request("https://example.test", {
        headers: {
          "x-vercel-ip-country": "XX",
          "x-vercel-ip-country-region": region,
          "sec-gpc": gpc,
        },
      }),
    );
    expect(result.headers.get("Cache-Control")).toContain("no-store");
    return result.json();
  };
  try {
    expect(await policy("")).toEqual({ aggregate: false, streamingAds: false });
    expect(await policy("A")).toEqual({ aggregate: true, streamingAds: false });
    expect(await policy("B")).toEqual({ aggregate: true, streamingAds: true });
    expect(await policy("B", "1")).toEqual({
      aggregate: true,
      streamingAds: false,
    });
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(await policy("B")).toEqual({
      aggregate: false,
      streamingAds: false,
    });
  } finally {
    vi.unstubAllEnvs();
  }
});
