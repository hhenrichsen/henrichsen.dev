import { test, expect } from "@playwright/test";
import { DEMO_PATH } from "./helpers";

// Every referenceable block on a page — image figures, tables, code frames,
// terminals, stepwise pairs, display math, animation players, fiddles —
// carries a per-kind ordinal and a stable anchor, and the ordinal itself is
// the link to it. Run R moved the placement to ONE rule: a left-aligned
// caption line below the block. See
// packages/plugins/src/rehype-numbered-blocks.ts.

test.describe("per-kind numbering", () => {
  test("each kind counts in document order with its own label", async ({ page }) => {
    await page.goto(DEMO_PATH);

    const chips = page.locator(".e-content .figure-number.frame-number");
    const labels = await chips.allInnerTexts();

    const byKind = (kind: string) => labels.filter((l) => l.startsWith(`${kind} `));
    // Still seven: the code/result split now takes the ordinal itself
    // instead of handing it to its inner code pane (the caption line has to
    // close the whole joined plate), which is a move, not a new number.
    expect(byKind("CODE")).toEqual(["CODE 01", "CODE 02", "CODE 03", "CODE 04", "CODE 05", "CODE 06", "CODE 07"]);
    expect(byKind("TERM")).toEqual(["TERM 01", "TERM 02"]);
    expect(byKind("STEP")).toEqual(["STEP 01", "STEP 02"]);
    expect(byKind("ANIM")).toEqual(["ANIM 01", "ANIM 02", "ANIM 03"]);
    expect(byKind("FIDDLE")).toEqual(["FIDDLE 01", "FIDDLE 02"]);
    expect(byKind("TABLE")).toEqual(["TABLE 01", "TABLE 02"]);
    expect(byKind("FIG")).toEqual(["FIG 01", "FIG 02"]);
  });

  test("display math joins the numbering as EQ, one per display block", async ({ page }) => {
    await page.goto(DEMO_PATH);
    // Eight rendered display blocks plus the one that falls back to its
    // quoted source — a failed formula is still a numbered equation.
    const eqs = page.locator('.e-content .figure-number[href^="#eq-"]');
    await expect(eqs).toHaveCount(9);
    await expect(eqs.first()).toHaveText("EQ 01");
    await expect(page.locator("#eq-01")).toHaveClass(/figure-block--eq/);
  });

  test("an image figure's caption number is the link, not a second chip", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const numbers = page.locator(".prose-figure__number");
    await expect(numbers).toHaveCount(2);
    await expect(numbers.first()).toHaveText("FIG 01");
    await expect(numbers.first()).toHaveAttribute("href", "#fig-01");
    await expect(page.locator("#fig-02")).toHaveClass(/prose-figure/);
  });

  test("a fiddle's inner code pane does not claim a CODE ordinal", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const fiddle = page.locator("#fiddle-01");
    await expect(fiddle.locator(".figure-number")).toHaveCount(1);
    await expect(fiddle.locator(".figure-number")).toHaveText("FIDDLE 01");
  });

  test("a derivation anchors off its authored id instead of taking a second number", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const derivation = page.locator("#derivation-04-03-1");
    await expect(derivation).toHaveClass(/derivation/);
    await expect(derivation.locator(".derivation__id")).toHaveAttribute(
      "href",
      "#derivation-04-03-1",
    );
    await expect(page.locator("#derivation-04-03-2")).toBeAttached();
  });

  test("a derivation keeps its identifier in its own header and takes no caption line", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const derivation = page.locator("#derivation-04-03-1");
    await expect(derivation.locator(".figure-number-line")).toHaveCount(0);
    await expect(derivation.locator(".derivation__header .derivation__id")).toHaveCount(1);
  });

  test("furniture inside a footnote is not numbered", async ({ page }) => {
    await page.goto(DEMO_PATH);
    await expect(page.locator(".footnotes .figure-number")).toHaveCount(0);
    await expect(page.locator(".footnote-note .figure-number")).toHaveCount(0);
  });
});

test.describe("caption line anatomy", () => {
  test("every line reads number → optional caption → hairline, left-aligned", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const lines = page.locator(".e-content .figure-number-line");
    const count = await lines.count();
    expect(count).toBeGreaterThan(10);

    for (let i = 0; i < count; i++) {
      const line = lines.nth(i);
      await expect(line.locator(".figure-number")).toHaveCount(1);
      await expect(line.locator(".figure-number-line__rule")).toHaveCount(1);

      const [lineBox, numberBox, ruleBox] = await Promise.all([
        line.boundingBox(),
        line.locator(".figure-number").boundingBox(),
        line.locator(".figure-number-line__rule").boundingBox(),
      ]);
      // The number leads at its own block's left edge (the fiddle breaks out
      // of the column, so this is per-block, not one page-wide x), and the
      // rule fills whatever is left rather than the line centering itself.
      expect(Math.abs(numberBox!.x - lineBox!.x)).toBeLessThanOrEqual(2);
      expect(ruleBox!.x).toBeGreaterThan(numberBox!.x + numberBox!.width - 1);
      expect(ruleBox!.width).toBeGreaterThan(20);
      expect(ruleBox!.x + ruleBox!.width).toBeCloseTo(lineBox!.x + lineBox!.width, 0);
    }
  });

  test("the line sits below its block, not above or inside it", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const figure = page.locator("#term-01");
    const plate = figure.locator(".terminal");
    const line = figure.locator(".figure-number-line");
    const [plateBox, lineBox] = await Promise.all([plate.boundingBox(), line.boundingBox()]);
    expect(lineBox!.y).toBeGreaterThanOrEqual(plateBox!.y + plateBox!.height - 1);
  });

  test("a kind with an authored caption carries it between the number and the rule", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const line = page.locator("#anim-01 .figure-number-line");
    const caption = line.locator(".mc-caption");
    await expect(caption).toHaveText("Example Presentation");

    const [numberBox, captionBox, ruleBox] = await Promise.all([
      line.locator(".figure-number").boundingBox(),
      caption.boundingBox(),
      line.locator(".figure-number-line__rule").boundingBox(),
    ]);
    expect(captionBox!.x).toBeGreaterThan(numberBox!.x);
    expect(ruleBox!.x).toBeGreaterThan(captionBox!.x);
    const style = await caption.evaluate((el) => getComputedStyle(el).fontStyle);
    expect(style).toBe("italic");
  });

  test("the fiddle's line stays on the prose measure even though its plate breaks out", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const fiddle = page.locator("#fiddle-01");
    const line = fiddle.locator("> .figure-number-line");
    const frame = fiddle.locator(".fiddle-frame");

    const [lineBox, frameBox, proseBox] = await Promise.all([
      line.boundingBox(),
      frame.boundingBox(),
      page.locator(".e-content > p").first().boundingBox(),
    ]);
    // The plate really is wider than the column...
    expect(frameBox!.width).toBeGreaterThan(proseBox!.width + 10);
    // ...but the identifier lines up with the prose, like every other kind's.
    expect(Math.abs(lineBox!.x - proseBox!.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(lineBox!.width - proseBox!.width)).toBeLessThanOrEqual(2);
  });

  test("a kind with no authored caption renders just the number and the rule", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const line = page.locator("#code-01 .figure-number-line");
    await expect(line.locator("> *")).toHaveCount(2);
  });
});

test.describe("self-links and :target", () => {
  test("clicking a number puts its anchor in the URL and targets the figure", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const chip = page.locator('.figure-number[href="#term-01"]');
    await chip.scrollIntoViewIfNeeded();
    await chip.click();

    await expect(page).toHaveURL(/#term-01$/);
    const targeted = await page
      .locator("#term-01")
      .evaluate((el) => el.matches(":target"));
    expect(targeted).toBe(true);

    // The :target treatment has to be visible, not just matched.
    const outline = await page
      .locator("#term-01")
      .evaluate((el) => getComputedStyle(el).outlineStyle);
    expect(outline).toBe("solid");
  });

  // mc/fiddle frames reach the numbering pass as MDX nodes rather than hast
  // elements, so their chips exercise a different code path from the wrap
  // kinds above — assert against the built page that they are real anchors.
  test("an MDX-shaped frame's chip is a real anchor and self-links like any other", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    for (const anchor of ["#anim-01", "#fiddle-01"]) {
      const chip = page.locator(`.e-content .figure-number[href="${anchor}"]`);
      await expect(chip).toHaveCount(1);
      await expect(chip).toHaveJSProperty("tagName", "A");
    }

    const chip = page.locator('.e-content .figure-number[href="#anim-01"]');
    await chip.scrollIntoViewIfNeeded();
    await chip.click();
    await expect(page).toHaveURL(/#anim-01$/);
  });

  test("a figure that is not the target carries no highlight", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const outline = await page
      .locator("#term-02")
      .evaluate((el) => getComputedStyle(el).outlineStyle);
    expect(outline).not.toBe("solid");
  });

  test("deep-loading a figure anchor lands scrolled to that figure", async ({ page }) => {
    await page.goto(`${DEMO_PATH}#table-02`);
    const figure = page.locator("#table-02");
    await expect(figure).toBeInViewport();

    const targeted = await figure.evaluate((el) => el.matches(":target"));
    expect(targeted).toBe(true);
  });

  test("a prose link to a figure anchor resolves the same way", async ({ page }) => {
    await page.goto(DEMO_PATH);
    await page.locator('.e-content p a[href="#term-01"]').click();
    await expect(page).toHaveURL(/#term-01$/);
    await expect(page.locator("#term-01")).toBeInViewport();
  });
});

test.describe("reduced motion", () => {
  test("the :target highlight is static, with no transition", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`${DEMO_PATH}#code-01`);
    const duration = await page
      .locator("#code-01")
      .evaluate((el) => getComputedStyle(el).transitionDuration);
    expect(duration).toBe("0s");
  });
});

// The `.md` pipeline reaches rehype through remark-rehype only: Astro runs
// rehype-raw AFTER the site's own rehype plugins, so anything a remark plugin
// serialized to raw HTML is invisible to the numbering pass. Both source
// kinds have to arrive with the same caption line.
test.describe("a plain-markdown page numbers the same blocks", () => {
  const MARKDOWN_PATH = "/lecture/demo/slides-kitchen-sink";

  test("an animation figure carries the shared caption line, not a bare caption", async ({
    page,
  }) => {
    await page.goto(MARKDOWN_PATH);
    const figure = page.locator(".mc-figure").first();
    await expect(figure).toHaveAttribute("id", "anim-01");

    const line = figure.locator(".figure-number-line");
    await expect(line.locator(".figure-number")).toHaveText("ANIM 01");
    await expect(line.locator(".mc-caption")).toHaveText("Deck heat");
    await expect(line.locator(".figure-number-line__rule")).toHaveCount(1);

    // The caption run belongs to the line, never left standing on its own.
    await expect(figure.locator("figcaption.mc-caption")).toHaveCount(0);
  });

  test("the deck cut from that page carries it too", async ({ page }) => {
    await page.goto(`${MARKDOWN_PATH}/slides`);
    const line = page.locator(".slide .mc-figure .figure-number-line").first();
    await expect(line.locator(".figure-number")).toHaveText("ANIM 01");
    await expect(line.locator(".mc-caption")).toHaveText("Deck heat");
  });
});
