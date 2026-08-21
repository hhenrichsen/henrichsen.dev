import { test, expect } from "@playwright/test";
import { DEMO_PATH, SEARCH_CHUNK_PATTERN } from "./helpers";

const MOTION_CANVAS_TAGGED = [
  "motion-canvas-monorepo",
  "motion-canvas-on-github-actions",
  "motion-canvas-render-docker",
];

test("zero search bytes load before the overlay is opened", async ({ page }) => {
  const requestUrls: string[] = [];
  page.on("request", (req) => requestUrls.push(req.url()));

  await page.goto(DEMO_PATH);
  await page.waitForLoadState("networkidle");
  expect(requestUrls.some((url) => SEARCH_CHUNK_PATTERN.test(url))).toBe(false);

  // Opening it is what pulls the chunk in — confirms the assertion above
  // is actually meaningful rather than the pattern never matching anything.
  await page.locator(".shell-header__prompt").click();
  await page.locator("[data-search-input]").fill("rust");
  await expect
    .poll(() => requestUrls.some((url) => SEARCH_CHUNK_PATTERN.test(url)), {
      timeout: 10000,
    })
    .toBe(true);
});

// A distinctive rule from src/search/overlay.css. The header's own
// searching-mode styles (prompt, ESC chip, --searching state) live in
// Header.astro and are expected on every page, so the probe has to name a
// selector that only the lazy sheet defines.
const OVERLAY_RULE = ".search-overlay__panel";

// document.styleSheets covers <link> and <style> in the served document;
// adoptedStyleSheets is a separate list the overlay chunk appends to.
async function overlayRuleSources(page: import("@playwright/test").Page): Promise<{
  document: boolean;
  adopted: boolean;
}> {
  return page.evaluate((rule) => {
    const textOf = (sheets: Iterable<CSSStyleSheet>): string => {
      let text = "";
      for (const sheet of sheets) {
        try {
          for (const cssRule of sheet.cssRules) text += cssRule.cssText;
        } catch {
          // A cross-origin sheet can't be read; none of ours are.
        }
      }
      return text;
    };
    return {
      document: textOf(document.styleSheets).includes(rule),
      adopted: textOf(document.adoptedStyleSheets).includes(rule),
    };
  }, OVERLAY_RULE);
}

test("the overlay's stylesheet ships with its chunk, not with the page", async ({ page }) => {
  await page.goto("/");
  await page.waitForLoadState("networkidle");

  const before = await overlayRuleSources(page);
  expect(before.document).toBe(false);
  expect(before.adopted).toBe(false);

  await page.locator(".shell-header__prompt").click();
  await expect(page.locator(".search-overlay__panel")).toHaveCount(1);

  const after = await overlayRuleSources(page);
  expect(after.adopted).toBe(true);
  expect(after.document).toBe(false);

  // The rules aren't merely present — they're the ones actually painting the
  // panel, which a sheet adopted in the wrong cascade position wouldn't be.
  await page.locator("[data-search-input]").fill("rust");
  await expect(page.locator(".search-overlay__panel")).toHaveCSS("position", "absolute");
});

test("prompt click opens the overlay without navigating", async ({ page }) => {
  await page.goto("/");
  await page.locator(".shell-header__prompt").click();
  await expect(page.locator(".shell-header")).toHaveClass(/shell-header--searching/);
  await expect(page.locator("[data-search-input]")).toBeFocused();
  await expect(page).toHaveURL(/\/$/);
});

test('"/" opens the overlay when focus is outside an input', async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("/");
  await expect(page.locator(".shell-header")).toHaveClass(/shell-header--searching/);
  await expect(page.locator("[data-search-input]")).toBeFocused();
});

test("Escape closes the overlay and returns focus to the prompt cell", async ({ page }) => {
  await page.goto("/");
  const prompt = page.locator(".shell-header__prompt");
  await prompt.click();
  await expect(page.locator(".shell-header")).toHaveClass(/shell-header--searching/);

  await page.keyboard.press("Escape");
  await expect(page.locator(".shell-header")).not.toHaveClass(/shell-header--searching/);
  await expect(prompt).toBeFocused();
});

test("reopening an already-open overlay keeps the query and the focus-return target", async ({
  page,
}) => {
  await page.goto("/");
  const prompt = page.locator(".shell-header__prompt");
  await prompt.click();

  const input = page.locator("[data-search-input]");
  await input.fill("rust type:guide");
  await expect(page.locator(".search-overlay__row").first()).toBeVisible();

  // Ctrl+K while the overlay is already open: a no-op per openSearchOverlay's
  // own contract, not a reset.
  await page.keyboard.press("Control+k");
  await expect(input).toHaveValue("rust type:guide");
  await expect(page.locator(".search-overlay__row").first()).toBeVisible();
  await expect(input).toBeFocused();

  // The focus-return target is still the prompt cell that opened it, not the
  // input the reopen would otherwise have recorded.
  await page.keyboard.press("Escape");
  await expect(prompt).toBeFocused();
});

test("typing a filtered query shows a count, the suggestion tokens, and consistent results", async ({
  page,
}) => {
  await page.goto("/");
  await page.locator(".shell-header__prompt").click();
  await page.locator("[data-search-input]").fill("rust type:guide");

  const status = page.locator(".search-overlay__status");
  await expect(status).toContainText(/\d+ match(es)? in \d+\.\d+s/, { timeout: 10000 });
  await expect(status).toContainText("try");
  await expect(status.locator(".search-overlay__suggestion")).toHaveText([
    "type:guide",
    "tag:motion-canvas",
    "heat:cast",
  ]);

  const rows = page.locator(".search-overlay__row");
  await expect(rows.first()).toBeVisible();
  const hrefs = await rows.evaluateAll((els) => els.map((el) => new URL(el.getAttribute("href")!, location.href).pathname));
  expect(hrefs.some((href) => href.includes("mini-posts-parse-env-rust"))).toBe(true);
  for (const href of hrefs) {
    expect(href).toMatch(/^\/guide\//);
  }

  const rustRow = page.locator('.search-overlay__row[href*="mini-posts-parse-env-rust"]');
  await expect(rustRow.locator(".search-overlay__row-title mark")).toHaveText("Rust");
  await expect(rustRow.locator(".search-overlay__row-chip")).toContainText("GUIDE");
  await expect(rustRow.locator(".search-overlay__dash")).toHaveCount(3);
});

test("clicking a suggestion token appends it and narrows the results", async ({ page }) => {
  await page.goto("/");
  await page.locator(".shell-header__prompt").click();
  const input = page.locator("[data-search-input]");
  await input.fill("type:guide");
  await expect(page.locator(".search-overlay__row").first()).toBeVisible();

  await page.locator(".search-overlay__suggestion", { hasText: "tag:motion-canvas" }).click();
  await expect(input).toHaveValue("type:guide tag:motion-canvas ");

  const rows = page.locator(".search-overlay__row");
  await expect(rows.first()).toBeVisible();
  const hrefs = await rows.evaluateAll((els) => els.map((el) => new URL(el.getAttribute("href")!, location.href).pathname));
  expect(hrefs.every((href) => MOTION_CANVAS_TAGGED.some((slug) => href.includes(slug)))).toBe(
    true,
  );
});

test("ArrowDown + Enter navigates to the active result's page", async ({ page }) => {
  await page.goto("/");
  await page.locator(".shell-header__prompt").click();
  const input = page.locator("[data-search-input]");
  await input.fill("type:guide tag:motion-canvas");
  await expect(page.locator(".search-overlay__row").first()).toBeVisible();

  await input.press("ArrowDown");
  await input.press("Enter");

  await page.waitForURL((url) => MOTION_CANVAS_TAGGED.some((slug) => url.pathname.includes(slug)));
  await expect(page.locator(".shell-header")).not.toHaveClass(/shell-header--searching/);
});

test("/search still renders and works with JS disabled (no-JS fallback)", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("/search");
  await expect(page.locator(".search-shell__input")).toBeVisible();
  await context.close();
});
