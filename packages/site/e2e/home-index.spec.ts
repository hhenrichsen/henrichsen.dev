import { test, expect } from "@playwright/test";

test.describe("home — doors", () => {
  test("renders four doors, each with up to three latest entries, and doors link through", async ({
    page,
  }) => {
    await page.goto("/");
    const doors = page.locator(".door");
    await expect(doors).toHaveCount(4);

    const titles = await doors.locator(".door__title").allTextContents();
    expect(titles).toEqual(["Blog", "Guides", "Snippets", "Lecture"]);

    for (const door of await doors.all()) {
      const entries = door.locator(".door__list > li:not(.door__empty)");
      const count = await entries.count();
      expect(count).toBeGreaterThan(0);
      expect(count).toBeLessThanOrEqual(3);
    }

    const blogDoor = doors.nth(0);
    const firstEntryHref = await blogDoor
      .locator(".door__entry")
      .first()
      .getAttribute("href");
    expect(firstEntryHref).toMatch(/^\/blog\//);
    await blogDoor.locator(".door__entry").first().click();
    await page.waitForURL(/\/blog\//);

    await page.goto("/");
    await page.locator('.door a.door__all[href="/guide"]').click();
    await page.waitForURL("**/guide");
  });
});

test.describe("guides index — filters", () => {
  test("a heat chip hides non-matching rows and restores on a second click", async ({
    page,
  }) => {
    await page.goto("/guide");
    const total = await page.locator("[data-index-row]").count();
    const castTotal = await page.locator('[data-index-row][data-heat="cast"]').count();
    expect(total).toBeGreaterThan(0);

    const castChip = page.locator('[data-heat-filter="cast"]');
    await castChip.click();
    await expect(page.locator("[data-index-row]:visible")).toHaveCount(castTotal);
    await expect(castChip).toHaveAttribute("aria-pressed", "true");

    await castChip.click();
    await expect(page.locator("[data-index-row]:visible")).toHaveCount(total);
    await expect(castChip).toHaveAttribute("aria-pressed", "false");
  });

  test("no-JS baseline shows every row", async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto("/guide");
    const total = await page.locator("[data-index-row]").count();
    expect(total).toBeGreaterThan(0);
    await expect(page.locator("[data-index-row]:visible")).toHaveCount(total);
    await context.close();
  });
});

test.describe("lecture index — course grouping", () => {
  test("groups sessions by course and marks the older course ARCHIVED", async ({
    page,
  }) => {
    await page.goto("/lecture");
    const courses = page.locator(".course");
    const count = await courses.count();
    expect(count).toBeGreaterThanOrEqual(2);

    const metas = await page.locator(".stripe-banner__meta").allTextContents();
    expect(metas.some((m) => m.includes("ARCHIVED"))).toBe(true);
    expect(metas.some((m) => !m.includes("ARCHIVED"))).toBe(true);
  });
});

// `transition:name` compiles to a `data-astro-transition-scope` attribute
// plus a generated `<style>` rule mapping that scope to the literal
// `view-transition-name` — the name is never a plain style attribute, so
// these read it back through getComputedStyle.
async function viewTransitionName(locator: import("@playwright/test").Locator) {
  return locator.evaluate((el) => getComputedStyle(el).viewTransitionName);
}

test.describe("view transitions — tagged elements", () => {
  test("index and article carry the same title view-transition-name", async ({ page }) => {
    await page.goto("/blog");
    const row = page.locator(".index-row").first();
    const href = await row.getAttribute("href");
    const indexName = await viewTransitionName(row.locator(".index-row__title"));
    expect(indexName).not.toBe("none");

    await row.click();
    await page.waitForURL(new RegExp(href!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    const articleName = await viewTransitionName(page.locator("h1.p-name"));
    expect(articleName).not.toBe("none");
    expect(articleName).toBe(indexName);
  });

  test("home page never renders a duplicate view-transition-name", async ({ page }) => {
    await page.goto("/");
    const names = await page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>("[data-astro-transition-scope]"))
        .map((el) => getComputedStyle(el).viewTransitionName)
        .filter((name) => name !== "none"),
    );
    expect(names.length).toBeGreaterThan(0);
    expect(new Set(names).size).toBe(names.length);
  });
});

test.describe("microformats", () => {
  test("article page exposes h-entry with p-name and dt-published", async ({ page }) => {
    await page.goto("/blog");
    const href = await page.locator(".index-row").first().getAttribute("href");
    await page.goto(href!);
    await expect(page.locator("article.h-entry")).toHaveCount(1);
    await expect(page.locator("article.h-entry .p-name")).toHaveCount(1);
    await expect(page.locator("article.h-entry time.dt-published")).toHaveAttribute(
      "datetime",
      /\d{4}-\d{2}-\d{2}/,
    );
  });

  test("home page exposes an h-card", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".h-card")).toHaveCount(1);
    await expect(page.locator(".h-card .p-name")).toHaveCount(1);
  });
});
