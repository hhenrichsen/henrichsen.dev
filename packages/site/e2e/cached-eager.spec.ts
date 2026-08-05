import { test, expect } from "@playwright/test";
import { DEMO_PATH, motionCanvasFigures } from "./helpers";

test("a cached engine stamp makes every figure hydrate eagerly on reload, respecting each scene's own autoplay semantics", async ({
  page,
}) => {
  await page.goto(DEMO_PATH);

  // A real activation is what stamps localStorage["mc-engine"] (see
  // runtime.ts) — do one instead of guessing the stamp's format ourselves.
  const figuresBeforeReload = motionCanvasFigures(page);
  await figuresBeforeReload.nth(1).locator(".mc-play-btn").click();
  await expect(figuresBeforeReload.nth(1).locator("canvas")).toBeVisible({
    timeout: 10000,
  });

  await page.reload();

  const figures = motionCanvasFigures(page);
  const count = await figures.count();
  expect(count).toBe(3);
  for (let i = 0; i < count; i++) {
    await expect(figures.nth(i).locator("canvas")).toBeVisible({ timeout: 10000 });
    await expect(figures.nth(i).locator(".mc-controls[data-mc-static]")).toHaveCount(0);
  }

  // index 1: autoplay-meta scene — advances with zero clicks.
  const autoplayTime = figures.nth(1).locator(".mc-time");
  const autoplayInitial = await autoplayTime.textContent();
  await expect
    .poll(() => autoplayTime.textContent(), { timeout: 10000 })
    .not.toBe(autoplayInitial);

  // index 2: no autoplay meta — eager hydration still happens, but playback
  // sits at 0:00 until a reader clicks play.
  const clickToPlayTime = figures.nth(2).locator(".mc-time");
  const clickToPlayInitial = await clickToPlayTime.textContent();
  expect(clickToPlayInitial).toMatch(/^0:00 \//);
  await page.waitForTimeout(2000);
  await expect(clickToPlayTime).toHaveText(clickToPlayInitial ?? "");

  await figures.nth(2).locator(".mc-play-btn").click();
  await expect
    .poll(() => clickToPlayTime.textContent(), { timeout: 10000 })
    .not.toBe(clickToPlayInitial);
});
