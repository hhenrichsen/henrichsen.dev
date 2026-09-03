import { test, expect } from "@playwright/test";

test.describe("home — doors", () => {
  test("renders four doors, with the expected blurb copy, and doors link through", async ({
    page,
  }) => {
    await page.goto("/");
    const doors = page.locator(".door");
    await expect(doors).toHaveCount(4);

    const titles = await doors.locator(".door__title").allTextContents();
    expect(titles).toEqual(["Blog", "Guides", "Snippets", "Lecture"]);

    const blurbs = await doors.locator(".door__desc").allTextContents();
    expect(blurbs).toEqual([
      "Opinionated and temporal personal thoughts.",
      "Guides and tutorials. Normally not very opinionated.",
      "Stream of consciousness and links to elsewhere.",
      "Archived and current course material.",
    ]);

    // Blog and Guides can each carry a hero card ahead of the line list;
    // Snippets and Lecture never do, so their full entry/course count is
    // just the line/card list.
    const blogEntries = doors.nth(0).locator(".door__hero, .door__list > li:not(.door__empty)");
    expect(await blogEntries.count()).toBeGreaterThan(0);
    expect(await blogEntries.count()).toBeLessThanOrEqual(3);

    const guideEntries = doors.nth(1).locator(".door__hero, .door__list > li:not(.door__empty)");
    expect(await guideEntries.count()).toBeGreaterThan(0);
    expect(await guideEntries.count()).toBeLessThanOrEqual(3);

    const blogDoor = doors.nth(0);
    const firstEntryHref = await blogDoor
      .locator(".door__hero, .door__entry")
      .first()
      .getAttribute("href");
    expect(firstEntryHref).toMatch(/^\/blog\//);
    await blogDoor.locator(".door__hero, .door__entry").first().click();
    await page.waitForURL(/\/blog\//);

    await page.goto("/");
    await page.locator('.door a.door__all[href="/guide"]').click();
    await page.waitForURL("**/guide");
  });

  test("the blog door's newest hero-carrying entry shows an image preview", async ({ page }) => {
    await page.goto("/");
    const blogDoor = page.locator(".door").nth(0);
    const hero = blogDoor.locator(".door__hero");
    await expect(hero).toHaveCount(1);
    await expect(hero.locator(".door__hero-media img")).toHaveAttribute("src", /\/img\//);
    await expect(hero).toHaveAttribute("href", /^\/blog\//);
  });

  test("the lecture door shows course codes with an active mark on the active course", async ({
    page,
  }) => {
    await page.goto("/");
    const lectureDoor = page.locator(".door--lecture");
    const activeCards = lectureDoor.locator(".door__course-card");
    await expect(activeCards).toHaveCount(1);
    await expect(activeCards.locator(".door__course-code")).toHaveText("SB04");
    await expect(activeCards.locator(".door__course-active")).toHaveText("ACTIVE");

    const archivedRows = lectureDoor.locator(".door__course-row");
    expect(await archivedRows.count()).toBeGreaterThanOrEqual(1);
    await expect(archivedRows.first().locator(".door__course-archived")).toHaveText("ARCHIVED");
  });

  test("the snippets door occupies the same row height as the lecture door", async ({
    page,
  }) => {
    await page.goto("/");
    const snippetsBox = await page.locator(".door--fill").boundingBox();
    const lectureBox = await page.locator(".door--lecture").boundingBox();
    expect(snippetsBox).not.toBeNull();
    expect(lectureBox).not.toBeNull();
    // Same grid row -> Grid's default row stretch makes both doors exactly
    // as tall as the taller of the two (Lecture, with its course cards).
    expect(Math.abs(snippetsBox!.height - lectureBox!.height)).toBeLessThanOrEqual(1);

    // The fill list itself grows to use that height rather than leaving
    // dead space above the "ALL" link.
    const fillList = page.locator(".door__list--fill").boundingBox();
    const allLink = page.locator(".door--fill .door__all").boundingBox();
    const [fillBox, allBox] = await Promise.all([fillList, allLink]);
    expect(fillBox).not.toBeNull();
    expect(allBox).not.toBeNull();
    expect(allBox!.y).toBeGreaterThanOrEqual(fillBox!.y + fillBox!.height - 1);
  });
});

test.describe("footer — full-bleed band", () => {
  test("the band spans the viewport, not just the shell column", async ({ page }) => {
    await page.goto("/");
    const footerBox = await page.locator(".shell-footer").boundingBox();
    const viewport = page.viewportSize();
    expect(footerBox).not.toBeNull();
    expect(viewport).not.toBeNull();
    expect(footerBox!.width).toBeGreaterThan(1120);
    expect(footerBox!.width).toBeCloseTo(viewport!.width, 0);
  });

  test("carries the site links, with rel=me on identity links", async ({ page }) => {
    await page.goto("/");
    const footer = page.locator(".shell-footer");
    await expect(footer.locator(".shell-footer__link")).toHaveText([
      "ABOUT",
      "RSS",
      "GITHUB",
      "LINKEDIN",
      "DISCORD",
    ]);
    await expect(
      footer.locator('a[href="https://github.com/hhenrichsen"]'),
    ).toHaveAttribute("rel", "me");
    await expect(footer.locator('a[href*="linkedin.com"]')).toHaveAttribute("rel", "me");
    // The built-with credit reads as a sentence after the copyright, in the
    // same line — not a separate row.
    await expect(footer.locator(".shell-footer__copy")).toContainText("Built with");
    await expect(footer.locator(".shell-footer__built")).toHaveCount(0);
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

  test("home page's h-card is the name and the route to the canonical card", async ({ page }) => {
    await page.goto("/");
    const card = page.locator(".h-card");
    await expect(card).toHaveCount(1);
    await expect(card.locator(".p-name")).toHaveCount(1);
    // Reduced to a link: /about owns the note, the photo and the identity
    // URL, so the homepage claims neither u-url nor p-note.
    await expect(card).toHaveAttribute("href", "/about");
    await expect(card).toHaveAttribute("rel", "author");
    await expect(page.locator(".u-url, .p-note")).toHaveCount(0);
    await expect(page.locator('head link[rel="author"]')).toHaveAttribute("href", "/about");
  });
});
