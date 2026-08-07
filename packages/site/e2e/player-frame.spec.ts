import { test, expect } from "@playwright/test";
import { DEMO_PATH, motionCanvasFigures } from "./helpers";

// Frame 03 "ANIMATION" invariant: activation swaps the media contents
// (poster -> canvas) and the controls' interactivity, never the chrome
// geometry. Mirrors fiddle.spec.ts's "no visual change on activation" —
// same before/after screenshot-diff technique, applied to the standalone
// player frame instead of the fiddle frame.
test.describe("persistent frame — no visual change on activation", () => {
  test("the frame screenshot before and after activation only differs inside the masked canvas box", async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(DEMO_PATH);
    const figure = motionCanvasFigures(page).first();
    const frame = figure.locator(".mc-frame");
    await frame.scrollIntoViewIfNeeded();

    // The canvas box (poster -> live animation) is the one legitimate
    // difference; the time readout is wall-clock-ish and would otherwise be
    // flaky diff noise unrelated to the frame's chrome.
    const mask = [figure.locator(".mc-canvas-box"), figure.locator(".mc-time")];
    const RELAYOUT_TOLERANCE = 0.01;

    await expect(frame).toHaveScreenshot("mc-frame-no-relayout.png", {
      mask,
      maxDiffPixelRatio: RELAYOUT_TOLERANCE,
    });

    await figure.locator(".mc-canvas-box").click();
    await expect(figure.locator("canvas")).toBeVisible({ timeout: 10000 });

    await expect(frame).toHaveScreenshot("mc-frame-no-relayout.png", {
      mask,
      maxDiffPixelRatio: RELAYOUT_TOLERANCE,
    });
  });
});

test.describe("fullscreen chip", () => {
  test("clicking it requests fullscreen on the frame and reflects the state on the button", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const figure = motionCanvasFigures(page).first();
    const chip = figure.locator(".mc-frame__fullscreen");
    await expect(chip).toHaveAttribute("aria-pressed", "false");

    // Fullscreen requires a real user gesture and can be flaky/unsupported
    // under headless Chromium — assert the request path via the DOM state
    // Playwright's own fullscreenchange listener (BaseLayout.astro) drives,
    // rather than asserting `document.fullscreenElement` directly.
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "true", { timeout: 5000 });
    await expect(chip).toHaveText("Exit fullscreen");

    // Clicking the fullscreen chip must not also trigger the broad
    // activation surface (it lives inside [data-motion-canvas]) — no canvas
    // should appear from this click alone.
    await expect(figure.locator("canvas")).toHaveCount(0);

    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "false", { timeout: 5000 });
    await expect(chip).toHaveText("Fullscreen");
  });
});
