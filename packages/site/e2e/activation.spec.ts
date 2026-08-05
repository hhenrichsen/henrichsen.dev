import { test, expect } from "@playwright/test";
import { DEMO_PATH, ENGINE_CHUNK_PATTERN, motionCanvasFigures } from "./helpers";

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
