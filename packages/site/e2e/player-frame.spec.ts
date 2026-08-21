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

test.describe("headerless frame", () => {
  test("the frame is media plus a control bar — no header, and the fullscreen control rides the bar", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const figure = motionCanvasFigures(page).first();
    await expect(figure.locator(".mc-frame__header")).toHaveCount(0);
    await expect(figure.locator(".mc-frame__label")).toHaveCount(0);

    const bar = figure.locator(".mc-controlbar");
    await expect(bar).toHaveCount(1);
    await expect(bar.locator(".mc-frame__fullscreen")).toHaveCount(1);
    await expect(bar.locator(".mc-controls")).toHaveCount(1);

    // The ANIMATION · <TITLE> vocabulary moved to the caption line below.
    const line = figure.locator(".figure-number-line");
    await expect(line.locator(".figure-number")).toHaveText(/^ANIM \d\d$/);
    await expect(figure).not.toContainText("ANIMATION");
  });

  test("a slideshow frame is headerless too, and keeps its segment controls", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const slideshow = page.locator("[data-motion-canvas]", {
      has: page.locator(".mc-progress-wrapper"),
    });
    await expect(slideshow.first().locator(".mc-frame__header")).toHaveCount(0);
    await expect(slideshow.first().locator(".mc-controlbar .mc-frame__fullscreen")).toHaveCount(1);
  });

  test("the control bar survives activation with the fullscreen button in place", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const figure = motionCanvasFigures(page).first();
    await figure.locator(".mc-canvas-box").click();
    await expect(figure.locator("canvas")).toBeVisible({ timeout: 10000 });

    const bar = figure.locator(".mc-controlbar");
    await expect(bar.locator(".mc-frame__fullscreen")).toHaveCount(1);
    // The hydrated controls replaced the static row inside the same bar,
    // ahead of the button rather than after it.
    await expect(bar.locator(".mc-controls[data-mc-static]")).toHaveCount(0);
    await expect(bar.locator(".mc-controls")).toHaveCount(1);
    const buttonIsLast = await bar.evaluate(
      (el) => el.lastElementChild?.classList.contains("mc-frame__fullscreen") ?? false,
    );
    expect(buttonIsLast).toBe(true);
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
    // The control-bar form is a square glyph button, so the state reads off
    // aria-label rather than the button's own text.
    await expect(chip).toHaveAttribute("aria-label", "Exit fullscreen");

    // Clicking the fullscreen chip must not also trigger the broad
    // activation surface (it lives inside [data-motion-canvas]) — no canvas
    // should appear from this click alone.
    await expect(figure.locator("canvas")).toHaveCount(0);

    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "false", { timeout: 5000 });
    await expect(chip).toHaveAttribute("aria-label", "Fullscreen");
  });
});
