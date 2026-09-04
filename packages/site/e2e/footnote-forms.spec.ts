import { expect, test } from "@playwright/test";
import { expectNoHorizontalScroll } from "./helpers";

// The fixture lecture that carries every footnote form in one sequence:
// packages/site/src/fixtures/content/lecture/sb04/02-Footnote-Forms.md.
const PATH = "/lecture/sb04/02-footnote-forms";

test.describe("footnote forms — one sequence, three ways of writing it", () => {
  test("numbers every form in document order, with one collected row each", async ({ page }) => {
    await page.goto(PATH);
    const rows = page.locator(".footnotes .footnote");
    await expect(rows).toHaveCount(8);
    await expect(rows.locator(".footnote__number")).toHaveText([
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
      "8",
    ]);
    // Nine markers for eight notes: the reference is cited twice.
    await expect(page.locator(".footnote-marker__link")).toHaveCount(9);
  });

  test("an inline marker sits at the word it follows, not at the end of the line", async ({
    page,
  }) => {
    await page.goto(PATH);
    const paragraph = page.locator(".e-content p", { hasText: "marks the word it follows" });
    const trailing = await paragraph.evaluate((el) => {
      const marker = el.querySelector(".footnote-marker")!;
      return (marker.nextSibling?.textContent ?? "").trim();
    });
    expect(trailing.startsWith("and the sentence carries on")).toBe(true);
  });

  test("an inline marker follows inline math in the same sentence", async ({ page }) => {
    await page.goto(PATH);
    const paragraph = page.locator(".e-content p", { hasText: "The estimator" });
    const previous = await paragraph.evaluate(
      (el) => el.querySelector(".footnote-marker")!.previousElementSibling?.className ?? "",
    );
    expect(previous).toContain("katex");
  });

  test("a named inline note carries its kicker in both renders", async ({ page }) => {
    await page.goto(PATH);
    await expect(page.locator("#footnote-2 .footnote__name")).toHaveText("On kickers");
    await expect(page.locator("#footnote-note-2 .footnote-note__name")).toHaveText("On kickers");
  });

  test("a reference cited twice keeps one entry, and both markers point at it", async ({
    page,
  }) => {
    await page.goto(PATH);
    const first = page.locator("#footnote-ref-4");
    const second = page.locator("#footnote-ref-4-2");
    await expect(first).toHaveAttribute("href", "#footnote-4");
    await expect(second).toHaveAttribute("href", "#footnote-4");
    await expect(page.locator("#footnote-note-4")).toHaveCount(1);
    await expect(page.locator("#footnote-4 .footnote__name")).toHaveText("On repetition");
    // The definition's second paragraph travels with it.
    await expect(page.locator("#footnote-4 .footnote__body")).toContainText("second paragraph");
    await expect(page.locator("#footnote-4 .footnote__back")).toHaveAttribute(
      "href",
      "#footnote-ref-4",
    );
  });

  test("an equation hosts its marker on the caption line, beside the EQ chip", async ({
    page,
  }) => {
    await page.goto(PATH);
    const line = page.locator("#eq-01 .figure-number-line");
    await expect(line.locator(".figure-number")).toHaveText("EQ 01");
    await expect(line.locator(".footnote-marker__link")).toHaveText("5");
  });

  test("a figure and a table host theirs the same way", async ({ page }) => {
    await page.goto(PATH);
    await expect(
      page.locator("#fig-01 .prose-figure__caption .footnote-marker__link"),
    ).toHaveText("6");
    await expect(page.locator("#table-01 .figure-number-line .footnote-marker__link")).toHaveText(
      "7",
    );
    await expect(page.locator(".footnote-host-marker")).toHaveCount(0);
  });

  test("the equation note's back-link lands on the equation, not on a paragraph", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      javaScriptEnabled: false,
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await page.goto(PATH);

    await page.locator("#footnote-5 .footnote__back").click();
    await expect(page).toHaveURL(new RegExp("#footnote-ref-5$"));
    const inside = await page
      .locator("#footnote-ref-5")
      .evaluate((el) => el.closest("#eq-01") !== null);
    expect(inside).toBe(true);
    await context.close();
  });

  test("with no JS every marker is a plain anchor into the collected section", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      javaScriptEnabled: false,
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await page.goto(PATH);

    const hrefs = await page
      .locator(".footnote-marker__link")
      .evaluateAll((links) => links.map((link) => link.getAttribute("href")));
    for (const href of hrefs) {
      await expect(page.locator(href!.slice(1) ? `[id="${href!.slice(1)}"]` : "body")).toHaveCount(
        1,
      );
    }
    await expect(page.locator(".e-content h2#footnotes")).toBeVisible();
    await context.close();
  });

  test("a card opens for the inline, reference and hosted forms alike", async ({ page }) => {
    await page.goto(PATH);
    for (const id of ["footnote-ref-1", "footnote-ref-4", "footnote-ref-5"]) {
      const marker = page.locator(`#${id}`);
      await marker.click();
      const number = (await marker.getAttribute("data-footnote"))!;
      const card = page.locator(`#footnote-note-${number}`);
      await expect(card).toBeVisible();
      await expect(card).toHaveClass(/footnote-note--card/);
      await page.keyboard.press("Escape");
    }
  });
});

test.describe("inline math holds the measure", () => {
  test("a long inline formula never widens the page at phone widths", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto(PATH);
    await expectNoHorizontalScroll(page, PATH);
  });
});
