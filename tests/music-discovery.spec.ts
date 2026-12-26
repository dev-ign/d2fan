import { test, expect, rejectOptionalTracking } from "./fixtures";

test("dragging selects once, neighboring covers select and the active link opens the release", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#music");
  await rejectOptionalTracking(page);
  const active = page.locator(".active-art");
  const selected = page.locator(".release-tabs [aria-current=true]");
  await expect(active).toHaveAccessibleName("Open SayYouLuvMe");
  await active.scrollIntoViewIfNeeded();
  await expect(active).toBeInViewport();
  const box = (await active.boundingBox())!;
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  async function drag(distance: number) {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + distance, y + 2, { steps: 6 });
    await page.mouse.up();
  }
  await drag(-90);
  await expect(selected).toHaveText("Shorty");
  await expect(active).toHaveAttribute("href", "/music/shorty");
  await expect(page).toHaveURL(/\/#music$/);
  await drag(90);
  await expect(selected).toHaveText("SayYouLuvMe");
  await drag(90);
  await expect(selected).toHaveText("12 Uvas");
  await page
    .locator(".neighbor-art--right")
    .click({ position: { x: box.width * 0.33, y: 60 } });
  await expect(selected).toHaveText("SayYouLuvMe");
  await expect(page).toHaveURL(/\/#music$/);
  await active.click();
  await expect(page).toHaveURL(/\/music\/sayyouluvme$/);
  await page.goBack();
  await expect(active).toBeVisible();
  await page.locator(".neighbor-art--left").press("Enter");
  await expect(active).toHaveAccessibleName("Open 12 Uvas");
  await page.getByRole("button", { name: "Support my journey" }).click();
  await expect(page.locator(".music-track strong")).toHaveText("12 Uvas");
  await page.keyboard.press("Escape");
  await active.press("Enter");
  await expect(page).toHaveURL(/\/music\/12-uvas$/);
  await expect(page.locator(".release-support")).toBeVisible();
  await expect(page.locator(".music-prices [aria-pressed=true]")).toHaveText(
    "US$5",
  );
});
