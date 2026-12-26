import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  eligibleOffer,
  releaseOffer,
  musicItem,
  liveApprovals,
  wavMasterBytes,
  type ReleaseOffer,
} from "../../../supabase/shared/release-commerce";
import { LocaleContext, type Locale } from "../../app/localeContext";
import { releases } from "../../data/content";
import { ReleaseSupport } from "./ReleaseSupport";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const offer: ReleaseOffer = {
  purpose: "music_download",
  releaseId: "cafe",
  itemId: "music-cafe",
  available: true,
  rightsApproved: true,
  audioReady: true,
  format: "WAV",
  currency: "usd",
  presets: [500],
  defaultMinor: 500,
};
it("accepts a fixed offer but fails closed on absent readiness, mismatched items and bad prices", () => {
  expect(eligibleOffer("cafe", offer)).toBe(true);
  expect(eligibleOffer("cafe")).toBe(false);
  expect(eligibleOffer("shorty", offer)).toBe(false);
  for (const change of [
    { audioReady: false },
    { rightsApproved: false },
    { available: false },
    { itemId: "music-shorty" },
    { defaultMinor: 1000 },
    { presets: [500, 500.5] },
    { custom: { minMinor: 501, maxMinor: 1000 } },
    { custom: { minMinor: 500, maxMinor: 499 } },
  ])
    expect(eligibleOffer("cafe", { ...offer, ...change })).toBe(false);
});

function show(id: string, locale: Locale = "en", compact = false) {
  const release = releases.find((r) => r.id === id)!;
  return render(
    <LocaleContext.Provider value={{ locale, setLocale: vi.fn() }}>
      <ReleaseSupport compact={compact} release={release} />
    </LocaleContext.Provider>,
  );
}

it("admits the twelve approved WAVs and keeps 12 Uvas closed", () => {
  vi.stubEnv("MODE", "development");
  expect(new Set(releases.map((r) => r.id)).size).toBe(releases.length);
  expect(Object.keys(liveApprovals)).toHaveLength(12);
  expect(Object.keys(wavMasterBytes)).toHaveLength(12);
  expect(wavMasterBytes.cafe).toBe(28_282_386);
  for (const release of releases) {
    const item = releaseOffer(release.id, "test");
    expect(musicItem(item?.itemId)?.title).toBe(release.title);
    expect(item?.presets).toEqual([100, 500, 1000]);
    expect(eligibleOffer(release.id, item)).toBe(true);
    const live = releaseOffer(release.id, "live");
    if (release.id !== "12-uvas") {
      expect(eligibleOffer(release.id, live)).toBe(true);
      expect(live).toMatchObject({
        format: "WAV",
        currency: "usd",
        presets: [100, 500, 1000],
        defaultMinor: 500,
        custom: { minMinor: 100 },
      });
      expect(item?.format).toBe("WAV");
      expect(
        wavMasterBytes[release.id as keyof typeof wavMasterBytes],
      ).toBeGreaterThan(44);
    } else {
      expect(live).toBeUndefined();
      expect(item?.format).toBe("MP3");
    }
    vi.stubEnv("DEV", false);
    expect(show(release.id).container.childElementCount).toBe(0);
    vi.stubEnv("DEV", true);
    const view = show(release.id, "en", true);
    expect(view.getByText("Support my journey")).toBeTruthy();
    view.unmount();
  }
});

it("shows only an explicitly approved production release without a test label", async () => {
  vi.stubEnv("PROD", true);
  vi.stubEnv("DEV", false);
  const { runtime } = await import("../../config/runtime");
  const enabled = runtime.commerceEnabled;
  const original = liveApprovals.cafe;
  const bytes = wavMasterBytes.cafe;
  try {
    runtime.commerceEnabled = true;
    delete liveApprovals.cafe;
    wavMasterBytes.cafe = 2048;
    expect(releaseOffer("cafe", "live")).toBeUndefined();
    expect(eligibleOffer("cafe", { ...offer, format: "MP3" })).toBe(false);
    liveApprovals.cafe = {
      available: true,
      rightsApproved: false,
      audioReady: true,
    };
    expect(show("cafe").container.childElementCount).toBe(0);
    liveApprovals.cafe.rightsApproved = true;
    expect(releaseOffer("cafe", "live")?.format).toBe("WAV");
    show("cafe", "en", true);
    fireEvent.click(screen.getByText("Support my journey"));
    expect(screen.queryByText("Stripe test mode")).toBeNull();
    expect(screen.getByText("Continue to Stripe")).toBeTruthy();
  } finally {
    runtime.commerceEnabled = enabled;
    if (bytes === undefined) delete wavMasterBytes.cafe;
    else wavMasterBytes.cafe = bytes;
    if (original) liveApprovals.cafe = original;
    else delete liveApprovals.cafe;
  }
});

it("reviews a configured song in development", () => {
  vi.stubEnv("MODE", "development");
  show("cafe");
  fireEvent.click(screen.getByRole("button", { name: "US$10" }));
  fireEvent.click(screen.getByRole("button", { name: "Support & download" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText("Café")).toBeTruthy();
  expect(dialog.getByText("US$10")).toBeTruthy();
});

it("validates custom USD and delivery email in Spanish without submitting anything", () => {
  vi.stubEnv("MODE", "commerce-review");
  vi.useFakeTimers();
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  show("sayyouluvme", "es");
  const custom = screen.getByRole("textbox");
  const action = screen.getByRole<HTMLButtonElement>("button", {
    name: /Apoya y descarga/,
  });
  for (const value of ["0,99", "1000000", "5e1", "6.001", ""]) {
    fireEvent.change(custom, { target: { value } });
    expect(action.disabled).toBe(true);
  }
  fireEvent.change(custom, { target: { value: "1250,50" } });
  fireEvent.click(action);
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText("SayYouLuvMe")).toBeTruthy();
  expect(dialog.getByText("US$1250,50")).toBeTruthy();
  const submit = dialog.getByRole("button", { name: "Simular pago seguro" });
  fireEvent.click(submit);
  expect(dialog.getByRole("alert")).toBeTruthy();
  fireEvent.change(dialog.getByRole("textbox"), {
    target: { value: "listener@example.test" },
  });
  fireEvent.click(submit);
  expect(dialog.queryByText("Simular pago seguro")).toBeNull();
  act(() => vi.advanceTimersByTime(600));
  expect(dialog.getByRole("status").textContent).toContain(
    "No vuelvas a pagar",
  );
  act(() => vi.advanceTimersByTime(1500));
  expect(dialog.getByText("Gracias por apoyar mi camino.")).toBeTruthy();
  expect(dialog.queryByRole("link")).toBeNull();
  expect(request).not.toHaveBeenCalled();
});

it("opens the selected song with fresh pricing from Music", () => {
  vi.stubEnv("MODE", "development");
  const first = show("cafe", "en", true);
  fireEvent.click(screen.getByText("Support my journey"));
  expect(screen.getByText("High-quality audio file")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "US$1" }));
  first.rerender(
    <LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
      <ReleaseSupport
        compact
        release={releases.find((r) => r.id === "shorty")!}
      />
    </LocaleContext.Provider>,
  );
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByText("Support my journey"));
  expect(screen.getByText("Shorty")).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "US$5", pressed: true }),
  ).toBeTruthy();
});
