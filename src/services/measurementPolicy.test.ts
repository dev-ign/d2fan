import { expect, it, vi } from "vitest";
import { GET } from "../../api/measurement-policy";
it("requires exact production regions and keeps automatic permissions separate", async () => {
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("AGGREGATE_REGIONS", "XX-A,XX-B");
  vi.stubEnv("STREAMING_AD_REGIONS", "XX-B");
  vi.stubEnv("STREAMING_POLICY_SECRET", "x".repeat(32));
  const policy = async (region: string, gpc = "0") => {
    const result = await GET(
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
    expect(await policy("B")).toEqual({
      aggregate: true,
      expires: expect.any(Number),
      streamingAds: expect.stringMatching(/^[\w-]+\.[\w-]+$/),
    });
    expect(await policy("B", "1")).toEqual({
      aggregate: true,
      streamingAds: false,
    });
    vi.stubEnv("AGGREGATE_REGIONS", "XX");
    expect((await policy("")).aggregate).toBe(true);
    vi.stubEnv("STREAMING_POLICY_SECRET", "");
    expect((await policy("B")).streamingAds).toBe(false);
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(await policy("B")).toEqual({
      aggregate: false,
      streamingAds: false,
    });
  } finally {
    vi.unstubAllEnvs();
  }
});
