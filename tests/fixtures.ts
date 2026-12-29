import { test as base, expect, type Page } from "@playwright/test";

export async function rejectOptionalTracking(page: Page) {
  const banner = page.getByRole("complementary", {
    name: /^(Your privacy choices|Tus opciones de privacidad)$/,
  });
  const rejected = await page.evaluate(
    () =>
      localStorage.getItem("jona:landingMeasurement") === "no" &&
      localStorage.getItem("jona:measurement") === "no",
  );
  if (!rejected) {
    await banner
      .getByRole("button", {
        name: /^(Essential only|Solo lo esencial|Opt out|Desactivar seguimiento)$/,
      })
      .click();
  }
  await expect(banner).toBeHidden();
}

// Legacy regressions exercise the English UI as a returning listener. Fresh
// Spanish-first behavior and locale switching are covered in localization.spec.
export const test = base.extend({
  page: async ({ page }, provide) => {
    await page.addInitScript(() => {
      try {
        if (!localStorage.getItem("jona:locale"))
          localStorage.setItem("jona:locale", "en");
      } catch {
        /* Optional storage. */
      }
    });
    await provide(page);
  },
});
export { expect };
