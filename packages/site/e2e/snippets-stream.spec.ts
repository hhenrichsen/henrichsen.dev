import { test, expect } from "@playwright/test";

// Both fixtures are draft-only (see content.config.ts's getPublishedCollection)
// and only reachable because playwright.config.ts builds with
// INCLUDE_DRAFTS=1 — same convention as DEMO_PATH in helpers.ts.
const PNPM_ID = "pnpm-why-flags";
const PLACEHOLDER_ID = "placeholder";

test.describe("snippets stream", () => {
  test("renders at least two entries' full content inline, not summaries", async ({ page }) => {
    await page.goto("/snippets");

    const pnpmEntry = page.locator(`#${PNPM_ID}`);
    const placeholderEntry = page.locator(`#${PLACEHOLDER_ID}`);
    await expect(pnpmEntry).toBeVisible();
    await expect(placeholderEntry).toBeVisible();

    // Full body text is present in the DOM up front — no click-to-expand,
    // no lazy-loaded placeholder swapped in later.
    await expect(pnpmEntry).toContainText("pnpm why --depth 1");
    await expect(pnpmEntry).toContainText("Second fixture");
    await expect(placeholderEntry).toContainText("Draft placeholder keeping the snippets collection");

    // The link-type entry's external link and title both render alongside
    // its body, not instead of it.
    await expect(pnpmEntry.locator(".stream-entry__title")).toHaveText(
      "Two flags that make pnpm why readable",
    );
    await expect(pnpmEntry.locator(".stream-entry__link")).toHaveAttribute(
      "href",
      "https://pnpm.io/cli/why",
    );
  });

  test("each entry carries a permalink on its meta row pointing to its own anchor", async ({
    page,
  }) => {
    await page.goto("/snippets");
    const permalink = page.locator(`#${PNPM_ID} .stream-entry__permalink`);
    await expect(permalink).toHaveAttribute("href", `/snippets#${PNPM_ID}`);
  });

  test("navigating straight to a snippet's anchor lands on it without a client-side hop", async ({
    page,
  }) => {
    await page.goto(`/snippets#${PNPM_ID}`);
    await expect(page.locator(`#${PNPM_ID}`)).toBeInViewport();
  });

  test("the standalone per-snippet page still exists as a valid permalink target", async ({
    page,
  }) => {
    const response = await page.goto(`/snippets/${PNPM_ID}`);
    expect(response?.ok()).toBe(true);
    await expect(page.locator("article.h-entry")).toHaveCount(1);
  });
});

test.describe("home door → snippets stream", () => {
  test("a snippet door entry links to the stream anchor, not the standalone page", async ({
    page,
  }) => {
    await page.goto("/");
    const entry = page.locator(".door--fill .door__entry").first();
    const href = await entry.getAttribute("href");
    expect(href).toMatch(/^\/snippets#/);
  });

  test("clicking a snippet door entry navigates to the stream and lands on that snippet", async ({
    page,
  }) => {
    await page.goto("/");
    const entry = page.locator(`.door--fill .door__entry[href="/snippets#${PNPM_ID}"]`);
    await entry.click();
    await page.waitForURL(new RegExp(`/snippets#${PNPM_ID}$`));
    await expect(page.locator(`#${PNPM_ID}`)).toBeInViewport();
    await expect(page.locator(`#${PNPM_ID}`)).toContainText("pnpm why --depth 1");
  });
});
