import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LocaleContext } from "../../app/localeContext";
import { releases } from "../../data/content";
import { analytics } from "../../services/analytics";
import { StreamingLinks } from "./StreamingLinks";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("keeps each catalog destination on one localized, isolated link", () => {
  for (const release of releases) {
    const view = render(
      <LocaleContext.Provider value={{ locale: "es", setLocale: vi.fn() }}>
        <StreamingLinks release={release} />
      </LocaleContext.Provider>,
    );
    const links = view.queryAllByRole("link");
    expect(links.map((link) => link.getAttribute("href")).sort()).toEqual(
      Object.values(release.streamingLinks).sort(),
    );
    for (const link of links) {
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
      expect(link.textContent).toContain("Escuchar");
    }
    view.unmount();
  }
});

it("coalesces rapid taps per link without suppressing later or keyboard activations", () => {
  const track = vi
    .spyOn(analytics, "trackStreaming")
    .mockImplementation(() => {});
  const now = vi.spyOn(performance, "now").mockReturnValue(100);
  const release = releases.find(({ id }) => id === "12-uvas")!;
  const view = render(
    <LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
      <StreamingLinks release={release} />
    </LocaleContext.Provider>,
  );
  const [spotify, apple] = view.getAllByRole("link");
  expect(fireEvent.click(spotify.querySelector("strong")!, { detail: 1 })).toBe(
    true,
  );
  fireEvent.click(spotify, { detail: 2 });
  fireEvent.click(apple, { detail: 1 });
  now.mockReturnValue(500);
  fireEvent.click(spotify, { detail: 1 });
  fireEvent.click(spotify, { detail: 0 });
  expect(track.mock.calls.map(([, platform]) => platform)).toEqual([
    "spotify",
    "appleMusic",
    "spotify",
    "spotify",
  ]);
});
