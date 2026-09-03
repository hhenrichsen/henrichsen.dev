import { test, expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { DEMO_PATH, activateFiddle, fiddleFigures, motionCanvasFigures } from "./helpers";

// A canvas painted at its scene resolution and stretched over a box of
// device pixels is soft on any hi-DPR screen. Both players size their
// backing store from the box they occupy times the screen's pixel ratio, so
// the rendered frame never has fewer pixels than the display shows.

interface Measured {
  backing: number;
  backingHeight: number;
  css: number;
  cssHeight: number;
}

// A canvas width is a whole number of pixels; the CSS box it covers is
// fractional.
const SUBPIXEL = 1;

async function measurePlayer(figure: Locator): Promise<Measured> {
  return figure.locator("canvas").evaluate((canvas: HTMLCanvasElement) => {
    const box = canvas.getBoundingClientRect();
    return {
      backing: canvas.width,
      backingHeight: canvas.height,
      css: box.width,
      cssHeight: box.height,
    };
  });
}

/**
 * Both axes scale together, so the backing store keeps the box's shape. A
 * height left behind by a resize shows up here and nowhere else.
 */
function expectSquareWithBox(measured: Measured): void {
  const { backing, backingHeight, css, cssHeight } = measured;
  expect(backingHeight).toBeGreaterThan(0);
  expect(Math.abs(backingHeight / backing - cssHeight / css)).toBeLessThan(0.02);
}

// The demo post carries both kinds of scene. Only the Player-backed one
// rescales live; a slide scene's chrome is a segment bar, not a scrub track.
function playerFigure(page: Page): Locator {
  return motionCanvasFigures(page)
    .filter({ has: page.locator(".mc-scrub-track") })
    .first();
}

async function activate(figure: Locator): Promise<void> {
  await figure.locator(".mc-canvas-box").click();
  await expect(figure.locator("canvas")).toBeVisible({ timeout: 15000 });
}

test.describe("player render scale — one device pixel per rendered pixel", () => {
  test.describe("on a 2x screen", () => {
    test.use({ deviceScaleFactor: 2 });

    test("an inline player covers its box in device pixels", async ({ page }) => {
      await page.goto(DEMO_PATH);
      const figure = playerFigure(page);
      await activate(figure);

      const measured = await measurePlayer(figure);
      expect(measured.backing).toBe(Math.max(1920, Math.round(measured.css * 2)));
      expectSquareWithBox(measured);
    });

    test("a fullscreen player matches its box exactly", async ({ page }) => {
      await page.goto(DEMO_PATH);
      const figure = playerFigure(page);
      await activate(figure);

      await figure.locator(".mc-frame__fullscreen").click();
      await expect
        .poll(async () => page.evaluate(() => document.fullscreenElement !== null))
        .toBe(true);

      // The box is now wider than the scene, so the scale leaves 1 and the
      // backing store lands on the box's device pixels.
      await expect
        .poll(
          async () => {
            const { backing, css } = await measurePlayer(figure);
            return Math.abs(backing - css * 2);
          },
          { timeout: 15000 },
        )
        .toBeLessThanOrEqual(SUBPIXEL);
      expectSquareWithBox(await measurePlayer(figure));
    });

    // Fullscreen with the code pane collapsed hands the preview the whole
    // screen — wide enough that its device pixels outrun the scene's own
    // 1920, so the harness has to raise its scale to keep up.
    test("a widened fiddle rescales to the device pixels of its box", async ({
      page,
    }) => {
      await page.goto(DEMO_PATH);
      const figure = fiddleFigures(page).first();
      await activateFiddle(figure);
      await expect(figure.locator(".fiddle-canvas-box")).toHaveAttribute(
        "data-fiddle-frame",
        /\d+/,
        { timeout: 30000 },
      );

      await figure.locator(".mc-frame__fullscreen").click();
      await expect
        .poll(async () => page.evaluate(() => document.fullscreenElement !== null))
        .toBe(true);
      await figure.locator('.fiddle-collapse[data-collapse-target="code"]').click();

      const harness = page.frames().find((frame) => frame !== page.mainFrame())!;
      const measure = async (): Promise<Measured> => {
        const canvas = await harness.evaluate(() => {
          const el = document.querySelector("canvas")!;
          return { width: el.width, height: el.height };
        });
        const box = await figure
          .locator(".fiddle-canvas-media")
          .evaluate((el) => {
            const rect = el.getBoundingClientRect();
            return { width: rect.width, height: rect.height };
          });
        return {
          backing: canvas.width,
          backingHeight: canvas.height,
          css: box.width,
          cssHeight: box.height,
        };
      };

      await expect
        .poll(
          async () => {
            const { backing, css } = await measure();
            return Math.abs(backing - css * 2);
          },
          { timeout: 15000 },
        )
        .toBeLessThanOrEqual(SUBPIXEL);
      const widened = await measure();
      expect(widened.backing).toBeGreaterThan(1920);
      expectSquareWithBox(widened);
    });

    test("a slide scene renders for the largest box it can occupy", async ({
      page,
    }) => {
      await page.goto(DEMO_PATH);
      const figure = motionCanvasFigures(page)
        .filter({ hasNot: page.locator(".mc-scrub-track") })
        .first();
      await activate(figure);

      // A presenting scene cannot be reloaded without losing its slide
      // state, so it is sized once for a fullscreen box instead.
      const fullscreenWidth = await page.evaluate(() =>
        Math.round(
          Math.min(screen.width, (screen.height * 16) / 9) * window.devicePixelRatio,
        ),
      );
      const { backing, backingHeight } = await measurePlayer(figure);
      expect(backing).toBe(Math.max(1920, fullscreenWidth));
      // The scene is 1920×1080: the backing store keeps that shape whatever
      // box it was sized for.
      expect(backingHeight).toBe(Math.round((backing * 1080) / 1920));
    });
  });

  test.describe("on a 1x screen", () => {
    test.use({ deviceScaleFactor: 1 });

    test("an inline player still renders at its scene resolution", async ({ page }) => {
      await page.goto(DEMO_PATH);
      const figure = playerFigure(page);
      await activate(figure);

      const measured = await measurePlayer(figure);
      expect(measured.css).toBeLessThan(1920);
      expect(measured.backing).toBe(1920);
      expectSquareWithBox(measured);
    });
  });
});
