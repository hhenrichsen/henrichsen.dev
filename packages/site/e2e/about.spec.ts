import { expect, test } from "@playwright/test";
import { LIGHTBOX_CHUNK_PATTERN } from "./helpers";

// This suite builds with INCLUDE_DRAFTS=1, so both placeholder pieces are on
// the grid; e2e-draft asserts what a public reader sees instead.

const ABOUT = "/about";

test.describe("/about — the page", () => {
  test("renders the bio and the grid", async ({ page }) => {
    await page.goto(ABOUT);
    await expect(page.locator("h1")).toHaveText("About");
    await expect(page.locator(".e-content p").first()).not.toBeEmpty();
    expect(await page.locator(".gallery__item").count()).toBeGreaterThan(0);
  });

  test("carries the site's h-card", async ({ page }) => {
    await page.goto(ABOUT);
    const card = page.locator(".h-card");
    await expect(card).toHaveCount(1);
    await expect(card.locator(".p-name")).toHaveText("Hunter Henrichsen");
    await expect(card.locator(".u-photo")).toHaveCount(1);
    await expect(card.locator('a[rel="me"]')).toHaveCount(2);
  });
});

test.describe("/about — no JS", () => {
  test.use({ javaScriptEnabled: false });

  test("every piece is a plain link to its full-size file", async ({ page }) => {
    await page.goto(ABOUT);
    const links = page.locator(".gallery__link");
    await expect(links).toHaveCount(2);
    for (const href of await links.evaluateAll((all) =>
      all.map((a) => a.getAttribute("href")),
    )) {
      expect(href).toMatch(/^\/_astro\/.+\.(png|jpe?g|webp|avif|gif)$/);
    }
    // No script ran, so nothing intercepted the anchor and no overlay exists.
    await expect(page.locator(".lightbox")).toHaveCount(0);
  });
});

test.describe("/about — lightbox", () => {
  test("opens, walks with the arrow keys, and closes on Escape", async ({ page }) => {
    await page.goto(ABOUT);
    const titles = await page.locator(".gallery__title").allInnerTexts();
    const first = page.locator(".gallery__link").first();
    const fullSize = (await first.getAttribute("href"))!;
    await first.click();

    const lightbox = page.locator(".lightbox");
    await expect(lightbox).toBeVisible();
    await expect(lightbox.locator(".lightbox__img")).toHaveJSProperty(
      "src",
      new URL(fullSize, page.url()).toString(),
    );
    await expect(lightbox.locator(".lightbox__counter")).toHaveText("1 / 2");
    await expect(lightbox.locator(".lightbox__title")).toHaveText(titles[0]);

    await page.keyboard.press("ArrowRight");
    await expect(lightbox.locator(".lightbox__counter")).toHaveText("2 / 2");
    await expect(lightbox.locator(".lightbox__title")).toHaveText(titles[1]);

    await page.keyboard.press("ArrowLeft");
    await expect(lightbox.locator(".lightbox__counter")).toHaveText("1 / 2");

    await page.keyboard.press("Escape");
    await expect(lightbox).toBeHidden();
  });

  test("loads its chunk on the first piece opened, not on page load", async ({ page }) => {
    const chunks: string[] = [];
    page.on("request", (request) => {
      if (LIGHTBOX_CHUNK_PATTERN.test(request.url())) chunks.push(request.url());
    });
    await page.goto(ABOUT);
    await expect(page.locator(".gallery__link").first()).toBeVisible();
    expect(chunks).toHaveLength(0);

    await page.locator(".gallery__link").first().click();
    await expect(page.locator(".lightbox")).toBeVisible();
    expect(chunks).toHaveLength(1);
  });

  test("closes from the close control", async ({ page }) => {
    await page.goto(ABOUT);
    await page.locator(".gallery__link").first().click();
    await expect(page.locator(".lightbox")).toBeVisible();
    await page.locator(".lightbox__close").click();
    await expect(page.locator(".lightbox")).toBeHidden();
  });
});
