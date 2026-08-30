import { expect, test } from "@playwright/test";

// Date.astro's contract: the static HTML is the absolute date (no-JS
// truth), and a page-chrome script upgrades the visible text to a
// relative form on load, keeping the absolute value in datetime/title.

async function firstPostPath(page: import("@playwright/test").Page): Promise<string> {
  await page.goto("/blog");
  const href = await page.locator(".index-row").first().getAttribute("href");
  if (!href) throw new Error("no post found on /blog");
  return href;
}

test("static HTML shows the absolute date and no relative wording pre-JS", async ({
  browser,
}) => {
  const setupPage = await (await browser.newContext()).newPage();
  const path = await firstPostPath(setupPage);
  await setupPage.close();

  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(path);

  const dates = page.locator("time.js-relative-date");
  await expect(dates.first()).toBeVisible();
  const count = await dates.count();
  for (let i = 0; i < count; i++) {
    const text = (await dates.nth(i).textContent())?.trim() ?? "";
    expect(text).toMatch(/^\d{4}\.\d{2}\.\d{2}$/);
    expect(text).not.toMatch(/ago|today|yesterday|last (week|month|year)|in \d/i);
  }
  await context.close();
});

test("a fixed clock upgrades the text to a relative form, keeping the absolute value in datetime/title", async ({
  browser,
}) => {
  const page = await (await browser.newContext()).newPage();
  const path = await firstPostPath(page);
  await page.goto(path);

  const posted = page.locator("time.js-relative-date").first();
  const datetime = await posted.getAttribute("datetime");
  const title = await posted.getAttribute("title");
  if (!datetime || !title) throw new Error("posted date missing datetime/title");

  // 3 days after the post's own date, at noon UTC — inside the day-unit
  // threshold (under a week) and clear of the "today"/"yesterday" edges.
  const fixedNow = new Date(datetime + "T00:00:00Z");
  fixedNow.setUTCDate(fixedNow.getUTCDate() + 3);
  fixedNow.setUTCHours(12);

  await page.clock.install({ time: fixedNow });
  await page.reload();

  const reloaded = page.locator("time.js-relative-date").first();
  await expect(reloaded).toHaveText("3 days ago");
  await expect(reloaded).toHaveAttribute("datetime", datetime);
  await expect(reloaded).toHaveAttribute("title", title);
});
