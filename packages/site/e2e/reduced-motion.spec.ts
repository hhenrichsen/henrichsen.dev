import { test, expect } from "@playwright/test";
import {
  activateScene,
  DEMO_PATH,
  motionCanvasFigures,
  primeCachedEngineFlag,
} from "./helpers";

test.use({ contextOptions: { reducedMotion: "reduce" } });

test("reduced motion: eager hydration still happens, but the autoplay-meta scene stays paused until clicked", async ({
  page,
}) => {
  await primeCachedEngineFlag(page);
  await page.goto(DEMO_PATH);

  const figures = motionCanvasFigures(page);
  const count = await figures.count();
  expect(count).toBe(3);
  for (let i = 0; i < count; i++) {
    await expect(figures.nth(i).locator("canvas")).toBeVisible({ timeout: 10000 });
  }

  // shouldAutoplay = settings.autoplay && !prefersReducedMotion() (see
  // presenter.ts) — reduced motion overrides the autoplay meta for Player
  // scenes, so this one hydrates paused despite the fast path.
  const autoplayTime = figures.nth(1).locator(".mc-time");
  const initial = await autoplayTime.textContent();
  expect(initial).toMatch(/^0:00 \//);
  await page.waitForTimeout(2000);
  await expect(autoplayTime).toHaveText(initial ?? "");

  await activateScene(figures.nth(1));
  await expect
    .poll(() => autoplayTime.textContent(), { timeout: 10000 })
    .not.toBe(initial);
});
