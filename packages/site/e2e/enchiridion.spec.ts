import { expect, test } from "@playwright/test";

// The enchiridion fixture note is draft-only, so this suite sees it because
// playwright.config.ts builds with INCLUDE_DRAFTS=1. The DRAFT_SERVE suite
// (e2e-draft) asserts the other direction: none of this reaches a public page.

const NOTE_PATH = "/enchiridion/fixture-note";
const LINKED_PUBLIC_PAGE = "/guide/mini-posts-parse-env-rust";

test.describe("enchiridion", () => {
  test("the listing streams notes newest first", async ({ page }) => {
    await page.goto("/enchiridion");
    await expect(page.locator("h1.index-header__title")).toHaveText("Enchiridion");
    const rows = page.locator(".index-list .index-row");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toHaveAttribute("href", NOTE_PATH);
    await expect(rows.first().locator(".index-row__tags")).toHaveText("garden");
  });

  test("a note renders through the shared post pipeline", async ({ page }) => {
    await page.goto(NOTE_PATH);
    await expect(page.locator("h1.post-plate__title")).toHaveText("Enchiridion Wiring Fixture");
    await expect(page.locator("a.post-plate__type")).toHaveAttribute("href", "/enchiridion");
    await expect(page.locator("body[data-garden]")).toHaveCount(1);
    await expect(page.locator(`a.garden-link[href="${LINKED_PUBLIC_PAGE}"]`)).toBeVisible();
    await expect(page.locator(".transclude--internal").first()).toBeVisible();
  });

  test("a public page the note links carries the backlink", async ({ page }) => {
    await page.goto(LINKED_PUBLIC_PAGE);
    await expect(page.locator("#linked-from")).toBeVisible();
    await expect(
      page.locator(`.backlinks a.backlinks__title[href="${NOTE_PATH}"]`),
    ).toBeVisible();
  });
});
