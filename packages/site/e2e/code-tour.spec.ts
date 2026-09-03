import { test, expect, type Page } from "@playwright/test";

// A `:::tour` renders every step's view at build time and ships them all, so
// the plate is complete before any script runs. The demo guide is draft-only
// and only reachable because playwright.config.ts builds with INCLUDE_DRAFTS=1.
const TOUR_PATH = "/guide/code-tour-demo";

const plate = ".code-tour[data-tour]";

async function tourReady(page: Page): Promise<void> {
  await page.locator(`${plate}[data-tour-live]`).waitFor();
}

function view(page: Page, step: number) {
  return page.locator(`${plate} .code-tour__view[data-step="${step}"]`);
}

test.describe("code tour — the prose plate", () => {
  test("the whole tour is in the served HTML, before any script runs", async ({ request }) => {
    const html = await (await request.get(TOUR_PATH)).text();
    expect(html).toContain('data-tour data-tour-steps="3"');
    // The final state is the one on show; the earlier views ride along hidden.
    expect(html).toContain('data-step="1" hidden');
    expect(html).toContain('data-step="2" hidden');
    expect(html).toContain('<div class="code-tour__view" data-step="3">');
    expect(html).toContain("<span data-tour-count>3 / 3</span>");
    // No step's caption is behind a button.
    expect(html).toContain("The join path opens by reading the lobby");
    expect(html).toContain("the commit is the only write left");
  });

  test("the plate joins the numbering as a CODE figure", async ({ page }) => {
    await page.goto(TOUR_PATH);
    await expect(page.locator('.e-content .figure-number[href="#code-01"]')).toHaveText("CODE 01");
    await expect(page.locator("#code-01 .code-tour")).toHaveCount(1);
  });

  test("stepping moves the view, the caption, the dots and the count together", async ({
    page,
  }) => {
    await page.goto(TOUR_PATH);
    await tourReady(page);

    await expect(view(page, 1)).toBeVisible();
    await expect(view(page, 3)).toBeHidden();
    await expect(page.locator(`${plate} [data-tour-count]`)).toHaveText("1 / 3");
    await expect(page.locator(`${plate} [data-tour-caption]`)).toContainText(
      "The join path opens by reading the lobby",
    );
    await expect(page.locator(`${plate} [data-tour-dot="1"]`)).toHaveAttribute(
      "data-zone",
      "current",
    );
    // Step one is the start of the walk, so there is nowhere to go back to.
    await expect(page.locator(`${plate} [data-tour-prev]`)).toBeDisabled();

    await page.locator(`${plate} [data-tour-next]`).click();
    await expect(view(page, 2)).toBeVisible();
    await expect(view(page, 1)).toBeHidden();
    await expect(page.locator(`${plate} [data-tour-count]`)).toHaveText("2 / 3");
    await expect(page.locator(`${plate} [data-tour-caption]`)).toContainText(
      "Reserve the seat atomically",
    );
    await expect(page.locator(`${plate} [data-tour-dot="1"]`)).toHaveAttribute(
      "data-zone",
      "behind",
    );

    await page.locator(`${plate} [data-tour-prev]`).click();
    await expect(view(page, 1)).toBeVisible();
    await expect(page.locator(`${plate} [data-tour-count]`)).toHaveText("1 / 3");

    // The last step disables the far end the same way the first does.
    await page.locator(`${plate} [data-tour-dot="3"]`).click();
    await expect(view(page, 3)).toBeVisible();
    await expect(page.locator(`${plate} [data-tour-next]`)).toBeDisabled();
  });

  test("the fold band and the diff gutter belong to the step that declares them", async ({
    page,
  }) => {
    await page.goto(TOUR_PATH);
    await tourReady(page);

    const fold = view(page, 1).locator(".code-fold");
    await expect(fold).toHaveCount(1);
    await expect(fold).toHaveAttribute("data-open", "false");
    await expect(view(page, 1).locator('[data-ins="true"]')).toHaveCount(0);

    await fold.locator(".code-fold__toggle").click();
    await expect(fold).toHaveAttribute("data-open", "true");

    await page.locator(`${plate} [data-tour-next]`).click();
    await expect(view(page, 2).locator(".code-fold")).toHaveCount(0);
    await expect(view(page, 2).locator('[data-del="true"]')).toHaveCount(1);
    await expect(view(page, 2).locator('[data-ins="true"]')).toHaveCount(2);
    await expect(view(page, 2).locator('[data-faded="true"]').first()).toBeAttached();

    // The line the step deletes is gone from every later view.
    await page.locator(`${plate} [data-tour-next]`).click();
    await expect(view(page, 3).locator('[data-line="7"]')).toHaveCount(0);
    await expect(view(page, 3).locator('[data-ins="true"]')).toHaveCount(0);
  });

  test("the arrows walk the tour while the focus is inside the plate", async ({ page }) => {
    await page.goto(TOUR_PATH);
    await tourReady(page);

    await page.locator(`${plate} [data-tour-next]`).focus();
    await page.keyboard.press("ArrowRight");
    await expect(view(page, 2)).toBeVisible();
    await page.keyboard.press("ArrowRight");
    await expect(view(page, 3)).toBeVisible();
    await page.keyboard.press("ArrowLeft");
    await expect(view(page, 2)).toBeVisible();

    // Outside the plate the arrows are the page's again.
    await page.locator("h1").first().click();
    await page.keyboard.press("ArrowRight");
    await expect(view(page, 2)).toBeVisible();
  });
});

test.describe("code tour — the no-JS contract", () => {
  test.use({ javaScriptEnabled: false });

  test("the plate is its final state and the captions are a numbered list", async ({ page }) => {
    await page.goto(TOUR_PATH);
    await expect(view(page, 3)).toBeVisible();
    await expect(view(page, 1)).toBeHidden();
    // The footer's controls cannot work, so the list carries the walk instead.
    await expect(page.locator(`${plate} .code-tour__foot`)).toBeHidden();
    const items = page.locator(`${plate} .code-tour__list > li`);
    await expect(items).toHaveCount(3);
    await expect(items.first()).toBeVisible();
    await expect(items.nth(1)).toContainText("Reserve the seat atomically");
    // Folded lines stay reachable without a toggle.
    await expect(view(page, 3).locator(".code-fold__lines")).toBeVisible();
  });
});
