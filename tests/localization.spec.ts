import { test, expect, type Page } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { rejectOptionalTracking } from "./fixtures";
const output = "artifacts/qa-bilingual";
async function switchLocale(page: Page, locale: "es" | "en") {
  await page.locator(".language-trigger").click();
  await page
    .getByRole("menuitemradio", { name: new RegExp(locale.toUpperCase()) })
    .click();
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
}
test.beforeAll(async () => {
  await mkdir(output, { recursive: true });
});

test("Spanish first, neutral globe, accessible selection, persistence and metadata across routes", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  await expect(page.locator(".site-nav")).toContainText("Música");
  await expect(page.locator(".hero-bio")).toContainText(
    "dominicano-estadounidense",
  );
  const trigger = page.locator(".language-trigger");
  const color = await trigger.evaluate((e) => getComputedStyle(e).color);
  await expect(trigger).toHaveAccessibleName("Cambiar idioma");
  await rejectOptionalTracking(page);
  await trigger.focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitemradio", { name: /ES/ })).toBeFocused();
  await expect(page.getByRole("menuitemradio", { name: /ES/ })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await page.keyboard.press("Home");
  await expect(page.getByRole("menuitemradio", { name: /EN/ })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(trigger).toBeFocused();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  expect(await trigger.evaluate((e) => getComputedStyle(e).color)).toBe(color);
  await expect(trigger).not.toContainText(/ES|EN/);
  await expect(page).toHaveTitle("Jona Ferreira — Music for Every Mood");
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    "content",
    /music for every mood/,
  );
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator(".privacy-banner")).toHaveCount(0);
  await page.locator(".featured-card").click();
  await expect(page.locator("#release-title")).toHaveText("SayYouLuvMe");
  await expect(page.locator(".release-artist")).toHaveText(
    "Jona Ferreira & SBFaraon",
  );
  await switchLocale(page, "es");
  await expect(
    page.getByRole("button", {
      name: "Dedícale esta canción a alguien especial",
    }),
  ).toBeVisible();
  await expect(page).toHaveURL("/music/sayyouluvme");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  await expect(page.locator(".privacy-banner")).toHaveCount(0);
  await trigger.click();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.click();
  await page.locator("#release-title").click();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.evaluate(() => localStorage.setItem("jona:locale", "bad-value"));
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  await page.evaluate(() => localStorage.removeItem("jona:locale"));
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
});

test("undecided visitors can use featured music, recovery and mobile discovery", async ({
  page,
}) => {
  await page.goto("/");
  const banner = page.getByRole("complementary", {
    name: "Tus opciones de privacidad",
  });
  await expect(banner).toBeInViewport();
  await page.locator(".featured-card").click();
  await expect(page).toHaveURL("/music/sayyouluvme");
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(page.locator(".stream-link").last()).toBeInViewport({
    ratio: 1,
  });
  await banner.scrollIntoViewIfNeeded();
  for (const name of ["Desactivar seguimiento", "Preferencias de privacidad"]) {
    const action = banner.getByRole("button", { name });
    await expect(action).toBeInViewport({ ratio: 1 });
    await action.click({ trial: true });
  }
  await page
    .getByRole("button", { name: "Escucha un adelanto" })
    .click({ trial: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("link", { name: "Explora más música" }).click();
  await expect(page).toHaveURL("/#music");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page
    .getByRole("button", { name: "¿Ya compraste? Recupera tu acceso" })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Recupera tu acceso al archivo" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(banner).toBeVisible();
});

test("gallery preserves two original views and appends all three portraits with dynamic count and input methods", async ({
  page,
}) => {
  const photos: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/photoss/")) photos.push(r.url());
  });
  await page.goto("/");
  await page
    .getByRole("button", { name: "Leer biografía del artista" })
    .click();
  const dialog = page.getByRole("dialog");
  const gallery = dialog.locator(".bio-photo");
  await expect(gallery.getByRole("status")).toHaveText("01 / 05");
  expect(photos).toHaveLength(0);
  await expect(gallery.locator(".bio-photo-current")).toHaveAttribute(
    "src",
    "/assets/raw-hero-1.webp",
  );
  await gallery.getByRole("button", { name: "Siguiente retrato" }).click();
  await expect(gallery.getByRole("status")).toHaveText("02 / 05");
  await expect(gallery.locator(".bio-photo-current")).toHaveAttribute(
    "src",
    "/assets/raw-hero-1.webp",
  );
  for (const [index, name] of ["jona1", "jona2", "jona7"].entries()) {
    await gallery.getByRole("button", { name: "Siguiente retrato" }).click();
    await expect(gallery.getByRole("status")).toHaveText(`0${index + 3} / 05`);
    await expect(gallery.locator(".bio-photo-current")).toHaveAttribute(
      "src",
      `/assets/photoss/${name}.webp`,
    );
    await expect(gallery.locator(".bio-photo-current")).toHaveCSS(
      "opacity",
      "1",
    );
    await page.screenshot({ path: `${output}/gallery-es-${name}.png` });
  }
  await gallery.focus();
  await page.keyboard.press("ArrowRight");
  await expect(gallery.getByRole("status")).toHaveText("01 / 05");
  await page.keyboard.press("ArrowLeft");
  await expect(gallery.getByRole("status")).toHaveText("05 / 05");
  await gallery.dispatchEvent("pointerdown", {
    pointerType: "touch",
    clientX: 250,
    clientY: 150,
  });
  await gallery.dispatchEvent("pointerup", {
    pointerType: "touch",
    clientX: 100,
    clientY: 155,
  });
  await expect(gallery.getByRole("status")).toHaveText("01 / 05");
  expect(photos.every((url) => url.endsWith(".webp"))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Leer biografía del artista" }),
  ).toBeFocused();
});

test("language changes preserve playback, release selection, scroll context and fan form drafts", async ({
  page,
}) => {
  let payload: Record<string, unknown> | undefined;
  await page.route("**/functions/v1/capture-fan", async (route) => {
    payload = route.request().postDataJSON();
    await route.fulfill({
      json: {
        success: true,
        data: {
          captureToken: "test",
          eventId: "locale:capture",
          delivery: "queued",
          magnetUrl: "https://storage.example.com/signed-wallpaper",
        },
      },
    });
  });
  await page.goto("/#music");
  await page.getByRole("button", { name: "Acción", exact: true }).click();
  await page
    .getByRole("button", { name: "Reproducir adelanto de Acción", exact: true })
    .click();
  await expect(
    page.getByRole("button", {
      name: "Pausar adelanto de Acción",
      exact: true,
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Contenta", exact: true }).click();
  await switchLocale(page, "en");
  await expect(page.locator('.release-tabs [aria-current="true"]')).toHaveText(
    "Contenta",
  );
  await expect(page).toHaveURL("/#music");
  await page.getByRole("button", { name: "Open audio player" }).click();
  await expect(page.locator(".player-track strong")).toHaveText("Acción");
  await expect(
    page.getByRole("button", { name: "Pause preview", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".player-popover")).not.toContainText(
    "GLOBAL PLAYER",
  );
  await page.getByRole("button", { name: "Open audio player" }).click();
  await page.locator("#stay-close").scrollIntoViewIfNeeded();
  const form = page.locator("#stay-close .capture-form");
  await form.getByLabel("YOUR EMAIL").fill("listener@example.com");
  await form.getByRole("checkbox").check();
  await switchLocale(page, "es");
  await expect(form.getByLabel("TU CORREO")).toHaveValue(
    "listener@example.com",
  );
  await expect(form.getByRole("checkbox")).toBeChecked();
  await form.getByRole("button", { name: "ÚNETE A LA CULTURA" }).click();
  await expect(
    page.getByRole("heading", { name: "Solicitud de novedades recibida." }),
  ).toBeVisible();
  expect(payload).toMatchObject({
    language: "es",
    email: "listener@example.com",
    emailMarketing: true,
  });
  await switchLocale(page, "en");
  await expect(
    page.getByRole("heading", { name: "Music updates requested." }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Download Acción wallpaper" }),
  ).toHaveAttribute("href", "https://storage.example.com/signed-wallpaper");
});

test("both languages fit all nine widths and simplified controls retain accessible layouts", async ({
  page,
}) => {
  test.setTimeout(180000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const measurements = [];
  await page.goto("/");
  for (const [width, height] of [
    [1920, 1080],
    [1440, 900],
    [1280, 800],
    [1024, 768],
    [768, 1024],
    [430, 932],
    [390, 844],
    [375, 812],
    [320, 740],
  ]) {
    await page.setViewportSize({ width, height });
    for (const locale of ["es", "en"] as const) {
      await page.evaluate(
        (locale) => localStorage.setItem("jona:locale", locale),
        locale,
      );
      await page.goto("/");
      await expect(page.locator("html")).toHaveAttribute(
        "data-scroll-ready",
        "true",
      );
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(page.locator("#hero-title")).toHaveText("JONA FERREIRA");
      await expect(page.locator("#hero-title span")).toHaveCount(0);
      await expect(page.locator("select")).toHaveCount(0);
      expect(await page.locator(".language-trigger:visible").count()).toBe(1);
      const bounds = await page.locator(".header-inner").boundingBox();
      const actions = await page.locator(".header-actions").boundingBox();
      expect(actions!.x + actions!.width).toBeLessThanOrEqual(width);
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await page.screenshot({ path: `${output}/hero-${locale}-${width}.png` });
      if (width <= 960) {
        await page
          .getByRole("button", {
            name: locale === "es" ? "Abrir menú" : "Open menu",
          })
          .click();
        await expect(
          page.getByRole("dialog").getByRole("button", {
            name: locale === "es" ? "APOYA LA MÚSICA" : "SUPPORT THE MUSIC",
          }),
        ).toBeVisible();
        await page.keyboard.press("Escape");
      }
      if (width === 1440 || width === 390) {
        await page.locator(".language-trigger").click();
        await page.screenshot({
          path: `${output}/language-${locale}-${width}.png`,
        });
        await page.keyboard.press("Escape");
        await page
          .getByRole("button", {
            name:
              locale === "es"
                ? "Leer biografía del artista"
                : "Read artist biography",
          })
          .click();
        await page
          .getByRole("button", {
            name: locale === "es" ? "Siguiente retrato" : "Next portrait view",
          })
          .click();
        await page
          .getByRole("button", {
            name: locale === "es" ? "Siguiente retrato" : "Next portrait view",
          })
          .click();
        await expect(page.locator('.bio-photo [role="status"]')).toHaveText(
          "03 / 05",
        );
        await expect(page.getByRole("dialog")).not.toContainText("THE ARTIST");
        await page.screenshot({
          path: `${output}/biography-${locale}-${width}.png`,
        });
        await page.keyboard.press("Escape");
        await page.locator("#music").scrollIntoViewIfNeeded();
        await expect(page.locator("#music")).not.toContainText(
          "Preview the full discography",
        );
        await page.getByRole("button", { name: "Shorty", exact: true }).click();
        await page
          .getByRole("button", {
            name: locale === "es" ? "Escuchar en" : "Listen on",
            exact: true,
          })
          .click();
        await expect(page.locator(".stream-menu")).not.toContainText(
          "OPEN ACCIÓN IN",
        );
        await page.screenshot({
          path: `${output}/music-${locale}-${width}.png`,
        });
        await page.keyboard.press("Escape");
        await page.getByRole("button", { name: "Acción", exact: true }).click();
        await page
          .getByRole("button", {
            name:
              locale === "es"
                ? "Reproducir adelanto de Acción"
                : "Play Acción preview",
            exact: true,
          })
          .click();
        await page
          .getByRole("button", {
            name:
              locale === "es"
                ? "Abrir reproductor de audio"
                : "Open audio player",
          })
          .click();
        await page.screenshot({
          path: `${output}/player-${locale}-${width}.png`,
        });
        await page
          .getByRole("button", {
            name:
              locale === "es"
                ? "Abrir reproductor de audio"
                : "Open audio player",
          })
          .click();
      }
      if (width > 960) await page.locator(".support-header").click();
      else {
        await page
          .getByRole("button", {
            name: locale === "es" ? "Abrir menú" : "Open menu",
          })
          .click();
        await page
          .getByRole("dialog")
          .getByRole("button", {
            name: locale === "es" ? "APOYA LA MÚSICA" : "SUPPORT THE MUSIC",
          })
          .click();
      }
      const dialog = page.getByRole("dialog");
      const geometry = await dialog.locator("h2").evaluate((element) => ({
        width: element.getBoundingClientRect().width,
        height: element.getBoundingClientRect().height,
        line: parseFloat(getComputedStyle(element).lineHeight),
        overflow: element.scrollWidth > element.clientWidth,
      }));
      expect(geometry.overflow).toBe(false);
      expect(geometry.height).toBeLessThanOrEqual(geometry.line * 1.4);
      await expect(dialog).not.toContainText(/DIRECT ARTIST SUPPORT|1 \/ 3/);
      await expect(dialog.locator("select")).toHaveCount(0);
      await page.screenshot({
        path: `${output}/support-${locale}-${width}.png`,
      });
      measurements.push({ width, height, locale, heading: geometry });
      await page.keyboard.press("Escape");
    }
  }
  await writeFile(
    `${output}/responsive.json`,
    JSON.stringify(measurements, null, 2),
  );
});

test("validation and failed requests translate without clearing drafts or reusing an edited request", async ({
  page,
}) => {
  const calls: Record<string, unknown>[] = [];
  await page.route("**/functions/v1/capture-fan", async (route) => {
    calls.push(route.request().postDataJSON());
    await route.fulfill({
      json:
        calls.length === 1
          ? {
              success: false,
              error: {
                code: "network",
                message: "Temporary delivery problem.",
                retryable: true,
              },
            }
          : {
              success: true,
              data: {
                captureToken: "saved",
                eventId: "capture:locale-retry",
                delivery: "queued",
              },
            },
    });
  });
  await page.goto("/#stay-close");
  const form = page.locator("#stay-close .capture-form");
  await form.getByLabel("TU CORREO").fill("invalid");
  await form.getByRole("button", { name: "ÚNETE A LA CULTURA" }).click();
  await expect(form.getByRole("status")).toHaveText(
    "Introduce un correo válido.",
  );
  await switchLocale(page, "en");
  await expect(form.getByRole("status")).toHaveText(
    "Enter a valid email address.",
  );
  await expect(form.getByLabel("YOUR EMAIL")).toHaveValue("invalid");
  await form.getByLabel("YOUR EMAIL").fill("listener@example.com");
  await form.getByRole("button", { name: "JOIN LA CULTURA" }).click();
  await expect(form.getByRole("status")).toHaveText(
    "Temporary delivery problem.",
  );
  await switchLocale(page, "es");
  await expect(form.getByRole("status")).toHaveText(
    "No se pudo completar. Tus datos siguen aquí; inténtalo otra vez.",
  );
  await expect(form.getByLabel("TU CORREO")).toHaveValue(
    "listener@example.com",
  );
  await form.getByRole("button", { name: "ÚNETE A LA CULTURA" }).click();
  await expect(
    page.getByRole("heading", { name: "Solicitud del wallpaper guardada." }),
  ).toBeVisible();
  expect(calls.map((c) => c.language)).toEqual(["en", "es"]);
  expect(calls[0].requestId).not.toBe(calls[1].requestId);
});

test("new portraits retain their full gallery frame on compact mobile and portrait tablet", async ({
  page,
}) => {
  test.setTimeout(60000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [width, height] of [
    [320, 740],
    [390, 844],
    [768, 1024],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await page
      .getByRole("button", { name: "Leer biografía del artista" })
      .click();
    const gallery = page.locator(".bio-photo");
    await gallery.getByRole("button", { name: "Siguiente retrato" }).click();
    await expect(gallery.getByRole("status")).toHaveText("02 / 05");
    for (const [i, name] of ["jona1", "jona2", "jona7"].entries()) {
      await gallery.getByRole("button", { name: "Siguiente retrato" }).click();
      await expect(gallery.getByRole("status")).toHaveText(`0${i + 3} / 05`);
      await expect(gallery.locator(".bio-photo-current")).toHaveAttribute(
        "src",
        `/assets/photoss/${name}.webp`,
      );
      const frame = await gallery.boundingBox();
      expect(frame!.width).toBeLessThan(width);
      expect(
        await page
          .getByRole("dialog")
          .evaluate((e) => e.scrollWidth <= e.clientWidth),
      ).toBe(true);
      await page.screenshot({
        path: `${output}/gallery-es-${name}-${width}.png`,
      });
    }
    await page.keyboard.press("Escape");
  }
});

test("fresh campaign visitors reach streaming links before privacy choices", async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(
    "/music/12-uvas?utm_source=qa&utm_medium=verification&utm_campaign=sprint_3a_1",
  );
  const banner = page.locator(".privacy-banner");
  const links = page.locator(".stream-link");
  const shot = async (name: string) => {
    await page.screenshot({
      path: info.outputPath(name + ".png"),
      animations: "disabled",
    });
  };
  await expect(links).toHaveCount(5);
  await expect(banner).toContainText(
    "Usamos cookies y compartimos actividad con Meta para medir nuestros anuncios de música.",
  );
  await expect(
    banner.getByRole("button", { name: "Desactivar seguimiento" }),
  ).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => true));
  for (const [width, height] of [
    [375, 667],
    [390, 844],
    [393, 852],
    [430, 932],
    [360, 800],
    [412, 915],
    [390, 640],
    [768, 1024],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height });
    await expect(links.first()).toBeInViewport({ ratio: 1 });
    await expect(links.last()).toBeInViewport({ ratio: 1 });
    await expect(banner).toBeInViewport({ ratio: 1 });
    expect(
      await banner.evaluate(
        (el) =>
          el.getBoundingClientRect().top >=
          document.querySelector(".stream-links")!.getBoundingClientRect()
            .bottom,
      ),
    ).toBe(true);
    if (width === 390 || width === 1440) await shot("es-" + height);
  }
  await switchLocale(page, "en");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot("en-mobile");
  await expect(banner).toContainText(
    "We use cookies and share activity with Meta to measure our music ads.",
  );
  for (let index = 0; index < 5; index++) {
    const link = links.nth(index);
    const destination = await link.getAttribute("href");
    expect(destination).toMatch(/^https:\/\//);
    await page
      .context()
      .route(destination!, (route) =>
        route.fulfill({ body: "QA destination" }),
      );
    await link.focus();
    const [popup] = await Promise.all([
      page.waitForEvent("popup"),
      index === 0 ? page.keyboard.press("Enter") : link.click(),
    ]);
    await expect(popup).toHaveURL(destination!);
    await popup.close();
  }
  await expect(banner).toBeVisible();
  await banner.getByRole("button", { name: "Privacy preferences" }).click();
  await expect(page.locator(".privacy-settings")).toBeVisible();
  await shot("settings");
  await page.keyboard.press("Escape");
  await page.locator(".release-support .support-continue").click();
  await expect(page.locator(".music-order")).toBeVisible();
  await shot("purchase");
  await page.reload();
  await switchLocale(page, "es");
  await banner
    .getByRole("button", { name: "Preferencias de privacidad" })
    .click();
  await expect(page.locator(".privacy-settings")).toBeVisible();
  await page.keyboard.press("Escape");
  await banner.getByRole("button", { name: "Desactivar seguimiento" }).click();
  await page.reload();
  await expect(links).toHaveCount(5);
  await expect(banner).toBeHidden();
  expect(
    await page.evaluate(() => localStorage.getItem("jona:measurement")),
  ).toBe("no");
});
