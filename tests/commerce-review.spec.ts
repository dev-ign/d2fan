import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { test, expect } from "@playwright/test";
import { releases } from "../src/data/content";
import targets from "../supabase/shared/payment-targets.json" with { type: "json" };

let root: string;
test.beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "catalog-review-"));
});
test.afterAll(async () => {
  if (root) await rm(root, { recursive: true, force: true });
});

// Build both environment gates. Serve only local files, even on the canonical origin.
test("catalog support on production and opt-in preview without external requests", async ({
  page,
  context,
}, info) => {
  test.setTimeout(180_000);
  const preview = "https://review.vercel.app";
  const production = targets.productionSite;
  const builds = new Map<string, string>();
  for (const [origin, environment] of [
    [preview, "preview"],
    [production, "production"],
  ]) {
    const dir = join(root, environment);
    execFileSync(
      process.execPath,
      [
        "node_modules/vite/bin/vite.js",
        "build",
        "--outDir",
        dir,
        "--logLevel",
        "error",
      ],
      {
        env: {
          ...process.env,
          VITE_VERCEL_ENV: environment,
          VITE_SUPABASE_URL: targets.productionProject,
          VITE_SUPABASE_PUBLISHABLE_KEY: "fixture",
          VITE_META_PIXEL_ID: "",
          VITE_SUPPORT_ENABLED: "false",
          VITE_COMMERCE_ENABLED: String(origin === production),
        },
      },
    );
    builds.set(origin, dir);
  }
  const unexpected: string[] = [];
  await context.route("**/*", async (route) => {
    const req = route.request();
    const { origin, pathname } = new URL(req.url());
    const dir = builds.get(origin);
    if (!dir || req.method() !== "GET" || pathname.startsWith("/functions/")) {
      unexpected.push(pathname);
      return route.abort();
    }
    const file = req.isNavigationRequest()
      ? "index.html"
      : decodeURIComponent(pathname);
    if (file.includes("..")) return route.abort();
    return route.fulfill({ path: join(dir, file) });
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  let locale = "es";
  await page.addInitScript(() => {
    localStorage.setItem("jona:measurement", "no");
    localStorage.setItem("jona:landingMeasurement", "no");
  });
  const shot = async (name: string) => {
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: info.outputPath(
        name + "-" + locale + "-" + page.viewportSize()!.width + ".png",
      ),
      fullPage: true,
      animations: "disabled",
    });
  };
  const offer = page.locator(".release-support");
  const compact = page.locator(".music-support-link");
  const dialog = page.locator(".music-order");
  expect(releases).toHaveLength(13);
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 960 });
    for (locale of ["es", "en"]) {
      const label = locale === "es" ? "Apoya mi camino" : "Support my journey";
      for (const origin of [preview, production]) {
        const simulation = origin === preview;
        const query = simulation ? "?review=commerce" : "";
        await page.goto(origin + "/music/12-uvas");
        await page.evaluate(
          (lang) => localStorage.setItem("jona:locale", lang),
          locale,
        );
        if (simulation) {
          await page.reload();
          await expect(page.locator(".release-capture")).toBeVisible();
          await expect(offer).toHaveCount(0);
          await shot("before-preview");
        }
        await page.goto(origin + "/" + query + "#music");
        for (const release of releases) {
          await page
            .locator(".release-tabs")
            .getByRole("button", { name: release.title, exact: true })
            .click();
          await expect(page.locator(".release-head h3")).toHaveText(
            release.title,
          );
          await expect(compact).toBeVisible();
          await expect(compact).toHaveText(label);
        }
        await compact.click();
        await expect(dialog.locator(".music-track strong")).toHaveText(
          "12 Uvas",
        );
        await expect(dialog.locator(".music-demo")).toHaveCount(
          simulation ? 1 : 0,
        );
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
        await page.locator("#music").screenshot({
          path: info.outputPath(
            (simulation ? "review" : "production") +
              "-music-" +
              locale +
              "-" +
              width +
              ".png",
          ),
        });
        for (const release of releases) {
          await page.goto(origin + "/music/" + release.slug + query, {
            waitUntil: "domcontentloaded",
          });
          await expect(offer.locator("h2")).toHaveText(label + ".");
          await expect(offer.locator(".support-continue")).toBeVisible();
          await expect(offer.locator("button.amount-button")).toHaveText([
            "US$1",
            "US$5",
            "US$10",
          ]);
          await expect(offer.locator('[aria-pressed="true"]')).toHaveText(
            "US$5",
          );
        }
        await expect(page.locator(".stream-action")).toHaveText(
          Array(5).fill(locale === "es" ? "Escuchar" : "Play"),
        );
        await expect(page.locator(".preview-action")).toBeVisible();
        await expect(page.locator(".release-preview progress")).toBeVisible({
          visible: width > 760,
        });
        await shot(simulation ? "after-review" : "production");
        await offer.locator(".support-continue").click();
        await expect(dialog.locator(".music-demo")).toHaveCount(
          simulation ? 1 : 0,
        );
        await expect(dialog).toBeVisible();
        await shot(simulation ? "review-dialog" : "production-dialog");
        if (simulation) {
          await dialog
            .locator('input[type="email"]')
            .fill("listener@example.test");
          await dialog.locator('button[type="submit"]').click();
          await expect(
            dialog.locator("button.support-continue:disabled"),
          ).toBeVisible();
          expect(context.pages()).toHaveLength(1);
        }
      }
    }
  }
  expect(unexpected).toEqual([]);
});
