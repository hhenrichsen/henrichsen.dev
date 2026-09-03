import { test, expect } from "@playwright/test";
import { DEMO_PATH, ENGINE_CHUNK_PATTERN, motionCanvasFigures } from "./helpers";

test.describe("draft build wiring", () => {
  test("demo page is reachable in the e2e build (drafts included)", async ({ page }) => {
    const response = await page.goto(DEMO_PATH);
    expect(response?.status()).toBe(200);
    await expect(page.locator("h1")).toContainText("Code Frames Demo");
  });
});

// No mc-engine localStorage stamp in this describe block: every test here
// starts from a genuinely fresh reader (Playwright gives each test its own
// context, so there's nothing to clear).
test.describe("poster sizing", () => {
  test("posters hold a 16:9 box and activation causes no layout shift", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const figures = motionCanvasFigures(page);
    const count = await figures.count();
    expect(count).toBe(3);

    for (let i = 0; i < count; i++) {
      const figure = figures.nth(i);
      const poster = figure.locator(".mc-poster");
      await expect(poster).toBeVisible();

      const posterBox = await poster.boundingBox();
      if (!posterBox) throw new Error(`figure ${i}: poster has no bounding box`);
      const ratio = posterBox.width / posterBox.height;
      expect(ratio).toBeGreaterThan((16 / 9) * 0.98);
      expect(ratio).toBeLessThan((16 / 9) * 1.02);

      const figureBoxBefore = await figure.boundingBox();
      if (!figureBoxBefore) throw new Error(`figure ${i}: no bounding box before activation`);

      await poster.click();
      await expect(figure.locator("canvas")).toBeVisible({ timeout: 10000 });

      const figureBoxAfter = await figure.boundingBox();
      if (!figureBoxAfter) throw new Error(`figure ${i}: no bounding box after activation`);
      expect(
        Math.abs(figureBoxAfter.height - figureBoxBefore.height),
      ).toBeLessThanOrEqual(2);
    }
  });
});

test.describe("the no-JS contract", () => {
  test("the poster is the whole player: no control is left visible but dead", async ({
    browser,
  }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto(DEMO_PATH);

    const figure = motionCanvasFigures(page).first();
    await expect(figure.locator(".mc-poster")).toBeVisible();
    // Fullscreen included: the Fullscreen API is script-only, so the button
    // could never do anything here.
    await expect(figure.locator(".mc-frame__fullscreen")).toBeHidden();
    const buttons = figure.locator(".mc-controls[data-mc-static] button");
    const count = await buttons.count();
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i++) await expect(buttons.nth(i)).toBeHidden();

    await context.close();
  });
});

test.describe("no-cache facade", () => {
  test("nothing engine-related loads or plays before activation", async ({ page }) => {
    const requestUrls: string[] = [];
    page.on("request", (req) => requestUrls.push(req.url()));

    await page.goto(DEMO_PATH);
    await page.waitForLoadState("networkidle");

    expect(requestUrls.filter((url) => ENGINE_CHUNK_PATTERN.test(url))).toEqual([]);

    const figures = motionCanvasFigures(page);
    const count = await figures.count();
    for (let i = 0; i < count; i++) {
      await expect(figures.nth(i).locator(".mc-controls[data-mc-static]")).toBeVisible();
      await expect(figures.nth(i).locator("canvas")).toHaveCount(0);
    }

    // Nothing auto-plays: give the fast path every chance to wrongly engage
    // before re-checking.
    await page.waitForTimeout(3000);
    for (let i = 0; i < count; i++) {
      await expect(figures.nth(i).locator("canvas")).toHaveCount(0);
    }
    expect(requestUrls.filter((url) => ENGINE_CHUNK_PATTERN.test(url))).toEqual([]);
  });
});
