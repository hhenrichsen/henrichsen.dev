import { test, expect, type Page } from "@playwright/test";
import { ENGINE_CHUNK_PATTERN, primeCachedEngineFlag } from "./helpers";

// A scene with no duration is a picture: the page prints it as a numbered
// figure with two stills — one per palette — and never asks for the engine.
const STATIC_PATH = "/guide/code-tour-demo";

const FIGURE = ".mc-static-figure";

/** Puts the page on a known theme, whatever the browser's own preference is. */
async function useTheme(page: Page, theme: "mocha" | "latte"): Promise<void> {
  await page.addInitScript((value) => {
    window.localStorage.setItem("theme", value);
  }, theme);
}

async function flipTheme(page: Page): Promise<void> {
  const wasLight = await page.evaluate(() =>
    document.documentElement.classList.contains("light"),
  );
  await page.locator("[data-theme-toggle]").first().click();
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.classList.contains("light")),
    )
    .toBe(!wasLight);
}

test("a static scene is a numbered figure with no player chrome", async ({ page }) => {
  await page.goto(STATIC_PATH);

  const figure = page.locator(FIGURE);
  await expect(figure).toHaveCount(1);
  await expect(figure).toHaveAttribute("id", "fig-01");
  await expect(figure.locator(".figure-number")).toHaveText("FIG 01");
  await expect(figure.locator(".figure-number")).toHaveAttribute("href", "#fig-01");
  await expect(figure.locator(".figure-number-line .mc-caption")).toHaveText(
    "Two events and the ground they share",
  );

  await expect(figure.locator(".mc-controls")).toHaveCount(0);
  await expect(figure.locator(".mc-controlbar")).toHaveCount(0);
  await expect(figure.locator("button")).toHaveCount(0);
  await expect(page.locator(`${FIGURE}[data-motion-canvas]`)).toHaveCount(0);
});

test("the page holding only a static scene never asks for the engine", async ({ page }) => {
  const requestUrls: string[] = [];
  page.on("request", (req) => requestUrls.push(req.url()));
  // The cached-engine fast path is the one that hydrates without a click, so
  // an activation hook that leaked onto the figure would fire here.
  await primeCachedEngineFlag(page);

  await page.goto(STATIC_PATH);
  await expect(page.locator(FIGURE)).toHaveCount(1);
  await page.locator(`${FIGURE} .mc-canvas-media`).click();
  await page.waitForTimeout(500);

  expect(requestUrls.filter((url) => ENGINE_CHUNK_PATTERN.test(url))).toEqual([]);
  expect(await page.locator(`${FIGURE} canvas`).count()).toBe(0);
});

test("the theme toggle swaps which still paints, in place", async ({ page }) => {
  await useTheme(page, "mocha");
  await page.goto(STATIC_PATH);

  const dark = page.locator(`${FIGURE} .mc-still--dark`);
  const light = page.locator(`${FIGURE} .mc-still--light`);
  await expect(dark).toBeVisible();
  await expect(light).toBeHidden();
  expect(await dark.getAttribute("src")).not.toBe(await light.getAttribute("src"));

  const box = await page.locator(`${FIGURE} .mc-canvas-box`).boundingBox();
  const darkBox = await dark.boundingBox();

  await flipTheme(page);

  await expect(light).toBeVisible();
  await expect(dark).toBeHidden();
  expect(await page.locator(`${FIGURE} .mc-canvas-box`).boundingBox()).toEqual(box);
  expect(await light.boundingBox()).toEqual(darkBox);
});

test("a reader who chose Latte gets the light still on first paint", async ({ page }) => {
  await useTheme(page, "latte");
  await page.goto(STATIC_PATH);
  await expect(page.locator(`${FIGURE} .mc-still--light`)).toBeVisible();
  await expect(page.locator(`${FIGURE} .mc-still--dark`)).toBeHidden();
});

test.describe("the no-JS contract", () => {
  test.use({ javaScriptEnabled: false });

  test("the figure paints a still and carries no controls", async ({ page }) => {
    await page.goto(STATIC_PATH);
    // Nothing flips the theme without scripts, so Mocha is the whole truth.
    await expect(page.locator(`${FIGURE} .mc-still--dark`)).toBeVisible();
    await expect(page.locator(`${FIGURE} .mc-still--light`)).toBeHidden();
    await expect(page.locator(`${FIGURE} .mc-controls`)).toHaveCount(0);
    await expect(page.locator(`${FIGURE} .figure-number`)).toHaveText("FIG 01");
  });
});
