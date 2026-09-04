import { test, expect, type Locator, type Page } from "@playwright/test";
import { DEMO_PATH, motionCanvasFigures } from "./helpers";

// Toggling the theme pushes the new palette into every live scene. A Player
// that is not playing dispatches no render of its own, so the canvas would
// otherwise keep the frame it drew under the old palette — the case this
// pins for a plain player, a beginSlide presenter, and a deck's scene.

const DECK_PATH = "/lecture/demo/slides-kitchen-sink/slides";
/** The kitchen sink's animation slide, matching slides.spec.ts. */
const ANIM_SLIDE = "4.6";

/**
 * The colour a canvas is mostly painted in, coarse enough that a scene still
 * playing keeps answering the same thing while a palette change moves it.
 */
async function dominantColor(canvas: Locator): Promise<string> {
  return canvas.evaluate((node) => {
    const element = node as HTMLCanvasElement;
    const pixels = element
      .getContext("2d")!
      .getImageData(0, 0, element.width, element.height).data;
    const counts = new Map<string, number>();
    for (let i = 0; i < pixels.length; i += 4 * 37) {
      if (pixels[i + 3]! < 128) continue;
      const key = `${pixels[i]! >> 4},${pixels[i + 1]! >> 4},${pixels[i + 2]! >> 4}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    let best = "";
    let seen = -1;
    for (const [key, count] of counts) {
      if (count > seen) {
        seen = count;
        best = key;
      }
    }
    return best;
  });
}

// Dispatched rather than clicked: the deck hides the site header, and the
// regression is about what the toggle's handler does, not where it sits.
async function flipTheme(page: Page): Promise<void> {
  const wasLight = await page.evaluate(() =>
    document.documentElement.classList.contains("light"),
  );
  await page.locator("[data-theme-toggle]").first().dispatchEvent("click");
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.classList.contains("light")),
    )
    .toBe(!wasLight);
}

/** The media box is the broad activation surface every scene shares. */
async function activate(figure: Locator): Promise<Locator> {
  await figure.locator(".mc-canvas-media").click();
  const canvas = figure.locator("canvas");
  await expect(canvas).toBeVisible({ timeout: 20000 });
  return canvas;
}

test("a paused player scene repaints in the new palette", async ({ page }) => {
  await page.goto(DEMO_PATH);
  // index 2: the click-to-play scene, which pauses again from its own button.
  const figure = motionCanvasFigures(page).nth(2);
  const canvas = await activate(figure);
  await figure.locator(".mc-play-btn").click();

  const before = await dominantColor(canvas);
  await flipTheme(page);
  await expect.poll(() => dominantColor(canvas), { timeout: 10000 }).not.toBe(before);
});

test("a beginSlide presenter scene repaints in the new palette", async ({ page }) => {
  await page.goto(DEMO_PATH);
  // index 0: the beginSlide scene, which parks at its first wait.
  const figure = motionCanvasFigures(page).nth(0);
  const canvas = await activate(figure);

  const before = await dominantColor(canvas);
  await flipTheme(page);
  await expect.poll(() => dominantColor(canvas), { timeout: 10000 }).not.toBe(before);
});

test("a deck's scene repaints in the new palette after the deck left its slide", async ({
  page,
}) => {
  await page.goto(`${DECK_PATH}#${ANIM_SLIDE}`);
  await page.locator('.deck[data-mode="deck"]').waitFor();
  const canvas = page.locator(".slide.is-current [data-motion-canvas] canvas").first();
  await expect(canvas).toBeVisible({ timeout: 20000 });
  const before = await dominantColor(canvas);

  // Off the slide the scene is deactivated, which is when a repaint request
  // has to survive until the deck comes back to it.
  await page.keyboard.press("ArrowDown");
  await flipTheme(page);
  await page.keyboard.press("ArrowUp");

  await expect(canvas).toBeVisible({ timeout: 20000 });
  await expect.poll(() => dominantColor(canvas), { timeout: 10000 }).not.toBe(before);
});
