import { test, expect } from "@playwright/test";
import {
  DEMO_PATH,
  ENGINE_CHUNK_PATTERN,
  mcInstanceCount,
  mcPresenterCount,
  motionCanvasFigures,
  primeCachedEngineFlag,
} from "./helpers";

test("activation loads the engine, reveals the canvas, and plays the autoplay-meta scene", async ({
  page,
}) => {
  const requestUrls: string[] = [];
  page.on("request", (req) => requestUrls.push(req.url()));

  await page.goto(DEMO_PATH);

  const figures = motionCanvasFigures(page);
  // index 1: the "autoplay" meta scene (data-autoplay="true").
  const autoplayFigure = figures.nth(1);
  await autoplayFigure.locator(".mc-play-btn").click();

  await expect
    .poll(() => requestUrls.some((url) => ENGINE_CHUNK_PATTERN.test(url)), {
      timeout: 10000,
    })
    .toBe(true);

  await expect(autoplayFigure.locator("canvas")).toBeVisible({ timeout: 10000 });
  await expect(autoplayFigure.locator(".mc-poster")).toHaveCount(0);

  const timeLabel = autoplayFigure.locator(".mc-time");
  const initialTime = await timeLabel.textContent();
  await expect
    .poll(() => timeLabel.textContent(), { timeout: 10000 })
    .not.toBe(initialTime);

  const engineRequestsAfterFirst = requestUrls.filter((url) =>
    ENGINE_CHUNK_PATTERN.test(url),
  ).length;

  // index 2: the click-to-play scene, activated second. The engine module is
  // already imported (browser ESM cache), so no additional chunk request
  // should fire.
  const clickToPlayFigure = figures.nth(2);
  await clickToPlayFigure.locator(".mc-play-btn").click();
  await expect(clickToPlayFigure.locator("canvas")).toBeVisible({ timeout: 10000 });

  const engineRequestsAfterSecond = requestUrls.filter((url) =>
    ENGINE_CHUNK_PATTERN.test(url),
  ).length;
  expect(engineRequestsAfterSecond).toBe(engineRequestsAfterFirst);
});

// A view-transition swap that lands while an activation is still awaiting the
// registry/scene import must not leave a presenter running against the
// detached container: the instance isn't registered yet, so before-swap's
// disposeAll can't see it, and only the activation's own epoch check can bail.
test("navigating away mid-activation leaks nothing and logs no errors", async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (error) => consoleErrors.push(String(error)));

  await page.goto(DEMO_PATH);

  const figure = motionCanvasFigures(page).nth(1);
  await figure.locator(".mc-play-btn").click();
  // No await on activation: the click's chunk/registry/scene chain is still
  // in flight when the client router swaps the document out from under it.
  await page.locator('a[href="/blog"]').first().click();
  await page.waitForURL("**/blog");

  await expect.poll(() => mcInstanceCount(page), { timeout: 10000 }).toBeLessThanOrEqual(0);
  // The presenter is built before the instance is registered, so this is the
  // count that can actually see an orphan against the detached container.
  await expect.poll(() => mcPresenterCount(page), { timeout: 10000 }).toBeLessThanOrEqual(0);
  expect(consoleErrors).toEqual([]);
});

// The activating flag is cleared on every outcome, and a click landing during
// an eager (forcePlay: false) hydration upgrades that activation instead of
// being discarded — a non-autoplay scene has to be playing after ONE click.
test("a click during eager hydration still starts a non-autoplay scene", async ({ page }) => {
  await primeCachedEngineFlag(page);
  await page.goto(DEMO_PATH);

  // index 2: the click-to-play scene (no autoplay meta), which the eager path
  // hydrates paused.
  const figure = motionCanvasFigures(page).nth(2);
  await figure.locator(".mc-play-btn").click();

  await expect(figure.locator("canvas")).toBeVisible({ timeout: 15000 });
  const timeLabel = figure.locator(".mc-time");
  const initialTime = await timeLabel.textContent();
  await expect.poll(() => timeLabel.textContent(), { timeout: 10000 }).not.toBe(initialTime);
  await expect(figure.locator("[data-motion-canvas-activating]")).toHaveCount(0);
});
