import { describe, expect, it, beforeEach, vi } from "vitest";
import {
  amountFromInput,
  normalizeEmail,
  boundedAttribution,
  validatePhone,
  validAmount,
} from "../../supabase/shared/validation";
import {
  signToken,
  verifyToken,
} from "../../supabase/functions/_shared/security";
import { attribution } from "./attribution";
const secret = "a-long-local-test-secret-with-at-least-32-characters";
describe("money and boundary validation", () => {
  it("uses integer cents and rejects malformed values", () => {
    expect(amountFromInput("15.25")).toBe(1525);
    for (const value of ["-5", "1e3", "5.001", "NaN", "Infinity", "5abc"])
      expect(amountFromInput(value)).toBeNull();
    expect(validAmount(499)).toBe(false);
    expect(validAmount(100001)).toBe(false);
    expect(validAmount(500)).toBe(true);
  });
  it("normalizes contact and bounds safe attribution", () => {
    expect(normalizeEmail(" Fan@Example.com ")).toBe("fan@example.com");
    expect(() => normalizeEmail("bad")).toThrow();
    expect(validatePhone("+18095551234")).toBe(true);
    expect(validatePhone("8095551234")).toBe(false);
    expect(
      boundedAttribution({
        utm_source: "instagram",
        email: "x@example.com",
        ref: "x@example.com",
        utm_content: "a".repeat(101),
      }),
    ).toEqual({ utm_source: "instagram" });
  });
});
describe("scoped access", () => {
  it("requires signature, scope, artist and unexpired time", async () => {
    const claims = {
      scope: "status" as const,
      sub: "attempt",
      artist: "jona-ferreira",
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 900,
    };
    const signed = await signToken(claims, secret);
    expect(
      (await verifyToken(signed, "status", "jona-ferreira", secret)).sub,
    ).toBe("attempt");
    for (const [value, scope, artist] of [
      [signed + "x", "status", "jona-ferreira"],
      [signed, "access", "jona-ferreira"],
      [signed, "status", "other"],
    ] as const)
      await expect(verifyToken(value, scope, artist, secret)).rejects.toThrow(
        "unauthorized",
      );
    await expect(
      verifyToken(
        await signToken({ ...claims, exp: 1 }, secret),
        "status",
        "jona-ferreira",
        secret,
      ),
    ).rejects.toThrow();
  });
});
describe("attribution", () => {
  beforeEach(() => {
    localStorage.clear();
    history.replaceState(null, "", "/");
  });
  it("preserves first campaign and separately updates last", () => {
    history.replaceState(
      null,
      "",
      "/?utm_source=instagram&utm_content=creative_a",
    );
    expect(attribution().firstTouch.utm_source).toBe("instagram");
    history.replaceState(null, "", "/music/accion?utm_source=direct");
    const next = attribution();
    expect(next.firstTouch.utm_source).toBe("instagram");
    expect(next.lastTouch).toEqual({
      utm_source: "direct",
      release: "accion",
      landing_path: "/music/accion",
    });
  });
});

it("blocks payment requests from preview and local builds targeting production, even with flags enabled", async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("VITE_SUPABASE_URL", "https://ylpioamwlgunckivzwof.supabase.co");
  vi.stubEnv("VITE_COMMERCE_ENABLED", "true");
  vi.stubEnv("VITE_SUPPORT_ENABLED", "true");
  try {
    for (const deployment of ["preview", "development", "production"]) {
      vi.resetModules();
      vi.stubEnv("VITE_VERCEL_ENV", deployment);
      vi.stubEnv("PROD", deployment !== "development");
      const { runtime } = await import("../config/runtime");
      expect(runtime.api).toBeTruthy();
      expect(runtime.supportEnabled || runtime.commerceEnabled).toBe(false);
      const { checkoutService, fanService, vaultService } =
        await import("./fan");
      await checkoutService.create({
        purpose: "tip",
        amountMinor: 500,
        requestId: crypto.randomUUID(),
        guestToken: crypto.randomUUID(),
      });
      await checkoutService.status("fixture");
      await fanService.recover("test@example.com");
      await vaultService.redeem("fixture");
      expect(fetchMock).not.toHaveBeenCalled();
    }
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  }
});

it("accepts the local HTTPS email return origin only for isolated development", async () => {
  vi.stubEnv("PROD", false);
  vi.stubEnv("DEV", true);
  vi.stubEnv("VITE_VERCEL_ENV", "");
  vi.stubEnv("VITE_SUPABASE_URL", "http://127.0.0.1:54321");
  try {
    for (const origin of ["https://localhost:5173", "https://localhost:5174"]) {
      vi.stubGlobal("location", new URL(origin));
      vi.resetModules();
      const { runtime } = await import("../config/runtime");
      expect(runtime.paymentApi).toBe(
        origin.endsWith(":5173") ? "http://127.0.0.1:54321/functions/v1" : "",
      );
    }
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  }
});

it("limits opt-in commerce simulation to Vercel preview builds with payment APIs closed", async () => {
  vi.stubEnv("PROD", true);
  vi.stubEnv("DEV", false);
  vi.stubEnv("VITE_COMMERCE_ENABLED", "true");
  vi.stubEnv("VITE_SUPPORT_ENABLED", "true");
  vi.stubEnv("VITE_SUPABASE_URL", "https://ylpioamwlgunckivzwof.supabase.co");
  try {
    for (const [environment, host, query, expected] of [
      ["preview", "example.vercel.app", "?review=commerce", true],
      ["preview", "example.vercel.app", "", false],
      ["preview", "example.vercel.app.invalid", "?review=commerce", false],
      ["production", "example.vercel.app", "?review=commerce", false],
      ["production", "jonaferreira.com", "?review=commerce", false],
    ] as const) {
      vi.resetModules();
      vi.stubEnv("VITE_VERCEL_ENV", environment);
      vi.stubGlobal("location", new URL("https://" + host + "/" + query));
      const { runtime } = await import("../config/runtime");
      expect(runtime.commerceReview).toBe(expected);
      if (host === "jonaferreira.com") {
        expect(runtime.commerceEnabled).toBe(true);
      } else {
        expect(runtime.paymentApi).toBe("");
        expect(runtime.paymentTestApi).toBe("");
        expect(runtime.supportEnabled || runtime.commerceEnabled).toBe(false);
      }
    }
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  }
});
