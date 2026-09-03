import { test, expect, type Locator } from "@playwright/test";
import { DEMO_PATH } from "./helpers";

// How many of the matched formulas came apart across lines. KaTeX splits an
// expression into one `.base` run per relation and binary operator, so a
// formula that broke is a `.katex-html` taller than its tallest run.
async function wrappedFormulas(formulas: Locator): Promise<number> {
  return formulas.evaluateAll(
    (nodes) =>
      nodes.filter((node) => {
        const html = node.querySelector(".katex-html");
        if (!html) return false;
        const runs = Array.from(html.querySelectorAll(":scope > .base"));
        const tallest = Math.max(...runs.map((run) => run.getBoundingClientRect().height));
        return html.getBoundingClientRect().height > tallest + 2;
      }).length,
  );
}

// remark-math + rehype-katex render at build time only — this suite proves
// no runtime JS ships for any of it, and that the CSS RemarkMathFlag.ts
// gates (packages/site/src/util/RemarkMathFlag.ts) only reaches pages that
// actually contain math.

test.describe("math — KaTeX build-time output", () => {
  test("the Math section renders real .katex output, one per formula", async ({ page }) => {
    await page.goto(DEMO_PATH);
    // Math section: 2 inline ($x = ...$, $f'(x) = 2x$) + 2 display
    // ($$...$$). Prose furniture section: 1 more inline formula (a repeat
    // of the quadratic formula, next to an inline code chip), plus the
    // chip-fix demo's bare $\sqrt{x}$ and inline fraction (2 more inline).
    // That's 7. The derivations add one inline .katex per non-empty
    // alignment cell — and no .katex-display at all, since the rows lay
    // their cells out in CSS rather than through KaTeX display blocks
    // (remark-derivation.ts). The Gnarly math section adds 6 more display
    // blocks (7 cases set as display math, minus `multline`, which doesn't
    // parse and renders as .katex-error instead of .katex-display).
    await expect(page.locator(".katex")).toHaveCount(70);
    await expect(page.locator(".katex-display")).toHaveCount(8);
  });

  test("the code span's literal `$x$` never renders as math", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const codeSpan = page.locator(".e-content code", { hasText: "$x$" });
    await expect(codeSpan).toHaveText("$x$");
    // Confirms the count above isn't accidentally counting one more formula
    // rendered from the code span's dollar signs.
    await expect(page.locator(".katex")).toHaveCount(70);
  });

  test("rehypeTypeset's quote-curling never reaches inside .katex", async ({ page }) => {
    await page.goto(DEMO_PATH);
    // Prose outside the math gets curled...
    await expect(page.locator(".e-content")).toContainText("Newton’s notation");
    // ...but the prime inside the formula's raw LaTeX source (f'(x), an
    // apostrophe in KaTeX's own MathML annotation) survives un-curled —
    // proof the .katex exclusion in rehype-typeset.ts held against real
    // rehype-katex output, not just its own class name. Matched exactly
    // (not a substring filter) so a second formula elsewhere on the page
    // that also happens to contain an "f" (the Prose furniture section's
    // \frac{...} repeat) can't collide with this one.
    const annotation = page.locator("annotation", { hasText: "f'(x) = 2x" });
    await expect(annotation).toHaveText("f'(x) = 2x");
  });

  test("the long display equation scrolls inside its own container, never the page body", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    // Located by scroll behavior rather than .last(): only one of the two
    // display blocks is wide enough to overflow.
    const displays = page.locator(".katex-display");
    const count = await displays.count();
    let longIndex = -1;
    for (let i = 0; i < count; i++) {
      const scrollable = await displays
        .nth(i)
        .evaluate((el) => el.scrollWidth > el.clientWidth);
      if (scrollable) {
        longIndex = i;
        break;
      }
    }
    expect(longIndex).toBeGreaterThanOrEqual(0);
    const longDisplay = displays.nth(longIndex);

    const overflowX = await longDisplay.evaluate((el) => getComputedStyle(el).overflowX);
    expect(overflowX).toBe("auto");

    const bodyNeverScrolls = await page.evaluate(
      () => document.body.scrollWidth === document.body.clientWidth,
    );
    expect(bodyNeverScrolls).toBe(true);
  });

  test("a display block sits on a quiet mantle band, with the scroll region inside it", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const display = page.locator(".katex-display").first();
    const figure = page.locator("#eq-01");

    const [background, mantle, padding, overflow] = await Promise.all([
      display.evaluate((el) => getComputedStyle(el).backgroundColor),
      page.evaluate(() => {
        const probe = document.createElement("span");
        probe.style.backgroundColor = "var(--mantle)";
        document.body.append(probe);
        const value = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return value;
      }),
      display.evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft)),
      display.evaluate((el) => getComputedStyle(el).overflowX),
    ]);
    expect(background).toBe(mantle);
    expect(padding).toBeGreaterThan(0);
    // The band IS the scroll region — a wide formula pans against the
    // band's own edges rather than escaping it.
    expect(overflow).toBe("auto");

    // None of the derivation frame's header chrome comes with it.
    await expect(figure.locator(".derivation__header")).toHaveCount(0);
    // ...and the band carries an EQ line below it.
    await expect(figure.locator(".figure-number-line .figure-number")).toHaveText("EQ 01");
  });

  test("a failed display block still gets a band-tone box and its own EQ line", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const figure = page.locator(".figure-block--eq", {
      has: page.locator("> .katex-error"),
    });
    await expect(figure).toHaveCount(1);
    await expect(figure.locator(".figure-number-line .figure-number")).toHaveText(/^EQ \d\d$/);
    const background = await figure
      .locator("> .katex-error")
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(background).not.toBe("rgba(0, 0, 0, 0)");
  });

  test("the inline chip's background fully contains a tall sqrt formula (no escaping vinculum)", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const chip = page.locator(".e-content .katex").filter({ has: page.locator(".sqrt") }).first();
    const inner = chip.locator(".katex-html");

    const [chipBox, innerBox] = await Promise.all([chip.boundingBox(), inner.boundingBox()]);
    expect(chipBox).not.toBeNull();
    expect(innerBox).not.toBeNull();

    // The chip's painted box must contain the formula's actual rendered
    // extent on both edges, not just line-height-approximate it.
    expect(chipBox!.y).toBeLessThanOrEqual(innerBox!.y + 0.5);
    expect(chipBox!.y + chipBox!.height).toBeGreaterThanOrEqual(
      innerBox!.y + innerBox!.height - 0.5,
    );
  });

  test("math is visible against both prose colors — inherits currentColor, not a hardcoded one", async ({
    page,
  }) => {
    for (const colorScheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.goto(DEMO_PATH);
      const katex = page.locator(".katex").first();
      const [katexColor, proseColor] = await Promise.all([
        katex.evaluate((el) => getComputedStyle(el).color),
        page.locator(".e-content p").first().evaluate((el) => getComputedStyle(el).color),
      ]);
      expect(katexColor).toBe(proseColor);
    }
  });

  test("the math page requests no KaTeX JS — CSS and fonts only", async ({ page }) => {
    const jsRequests: string[] = [];
    page.on("request", (req) => {
      const url = req.url();
      if (/katex/i.test(url) && /\.js(\?|$)/i.test(url)) jsRequests.push(url);
    });
    const fontResponses: number[] = [];
    page.on("response", (res) => {
      if (/KaTeX_.*\.(woff2?|ttf)$/i.test(res.url())) fontResponses.push(res.status());
    });

    await page.goto(DEMO_PATH);
    // Force the fonts to actually resolve (not just declared in @font-face).
    await page.evaluate(() => document.fonts.ready);

    expect(jsRequests).toEqual([]);
    expect(fontResponses.length).toBeGreaterThan(0);
    for (const status of fontResponses) expect(status).toBe(200);
  });

  test("a derivation's cells carry no inline-chip background", async ({ page }) => {
    await page.goto(DEMO_PATH);
    // The chip treatment belongs to inline math in prose; a derivation's
    // cells are inline KaTeX fragments only as an implementation detail,
    // and the frame owns their presentation (global.css's
    // `.e-content .derivation__cell .katex` exemption).
    const cells = page.locator(".derivation__row .katex");
    const count = await cells.count();
    expect(count).toBeGreaterThan(0);
    const backgrounds = await cells.evaluateAll((nodes) =>
      nodes.map((node) => getComputedStyle(node).backgroundColor),
    );
    for (const background of backgrounds) {
      expect(background).toBe("rgba(0, 0, 0, 0)");
    }
    // ...while inline math in prose still gets one, so this proves an
    // exemption rather than a removed rule.
    const proseChip = page.locator(".e-content p .katex").first();
    const chipBackground = await proseChip.evaluate(
      (el) => getComputedStyle(el).backgroundColor,
    );
    expect(chipBackground).not.toBe("rgba(0, 0, 0, 0)");
  });

  test("the alignat derivation holds all three alignment boundaries across its rows", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const rows = page.locator("#derivation-alignat .derivation__row");
    await expect(rows).toHaveCount(3);
    // `\begin{alignat}{3}` — three alignment pairs, so six cells per row.
    for (let i = 0; i < 3; i++) {
      await expect(rows.nth(i).locator(".derivation__cell")).toHaveCount(6);
    }
    // Cells 1, 3 and 5 are the right-hand half of each pair; each boundary
    // has to land on one x across every row for the columns to read.
    for (const column of [1, 3, 5]) {
      const lefts: number[] = [];
      for (let i = 0; i < 3; i++) {
        const box = await rows.nth(i).locator(".derivation__cell").nth(column).boundingBox();
        expect(box).not.toBeNull();
        lefts.push(box!.x);
      }
      expect(Math.max(...lefts) - Math.min(...lefts)).toBeLessThanOrEqual(1);
    }
  });

  test("a cases env, a matrix of matrices and a cfrac tower survive as aligned rows", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const rows = page.locator("#derivation-stack .derivation__row");
    await expect(rows).toHaveCount(3);
    // Two cells per row: none of the three constructs' own `&` columns or
    // `\\` breaks (the cases env's `\\[1ex]` included) split their row.
    for (let i = 0; i < 3; i++) {
      await expect(rows.nth(i).locator(".derivation__cell")).toHaveCount(2);
    }
    await expect(page.locator("#derivation-stack .derivation__cell--error")).toHaveCount(0);
    // The nested delimiters really rendered, rather than falling back.
    await expect(rows.nth(1).locator(".mopen").first()).toBeVisible();

    // The alignment point still holds across rows of wildly different
    // height — a one-line row next to a five-level cfrac tower.
    const lefts: number[] = [];
    const heights: number[] = [];
    for (let i = 0; i < 3; i++) {
      const box = await rows.nth(i).locator(".derivation__cell").nth(1).boundingBox();
      expect(box).not.toBeNull();
      lefts.push(box!.x);
      heights.push(box!.height);
    }
    expect(Math.max(...lefts) - Math.min(...lefts)).toBeLessThanOrEqual(1);
    // Guards the guard: the alignment assertion above would be trivially
    // true if the constructs had collapsed to single lines. All three are
    // multi-line — the shortest still stacks two cases — and they differ
    // enough in height that the baseline is doing real work.
    const oneLine = await page
      .locator("#derivation-04-03-1 .derivation__row")
      .first()
      .locator(".derivation__cell")
      .nth(1)
      .boundingBox();
    expect(Math.min(...heights)).toBeGreaterThan(oneLine!.height * 2);
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(10);
  });

  test("unrenderable LaTeX shows the error treatment instead of failing the build", async ({
    page,
  }) => {
    for (const colorScheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.goto(DEMO_PATH);

      // `multline` is not a KaTeX environment: the whole block falls back to
      // its quoted source.
      const blockError = page.locator(".figure-block--eq > .katex-error");
      await expect(blockError).toBeVisible();
      await expect(blockError).toContainText("\\begin{multline}");

      const [errorColor, red, label] = await Promise.all([
        blockError.evaluate((el) => getComputedStyle(el).color),
        page.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue("--red").trim(),
        ),
        blockError.evaluate((el) => getComputedStyle(el, "::before").content),
      ]);
      // The tone arrives from the shared errorColor option as
      // `color:var(--red)`, so it resolves per theme rather than to KaTeX's
      // pinned #cc0000.
      expect(errorColor).not.toBe("rgb(204, 0, 0)");
      expect(label).toContain("RENDER ERROR");
      expect(red.length).toBeGreaterThan(0);

      // Same treatment one level down, inside a derivation frame's cell.
      const cellError = page.locator("#derivation-broken .derivation__cell--error");
      await expect(cellError.first()).toBeVisible();
      await expect(cellError).toHaveCount(2);
      await expect(cellError.first().locator(".katex-error")).toContainText("\\begin{nope}");
    }
  });

  test("a formula with one undefined command still typesets around it", async ({ page }) => {
    await page.goto(DEMO_PATH);
    // `\tensor` needs a LaTeX package KaTeX doesn't carry. KaTeX paints the
    // one token and sets the rest, which is the more useful failure than
    // dropping the formula — and the integrals around it are proof.
    const tensorToken = page.locator(".e-content .mord", { hasText: /^\\tensor$/ }).first();
    await expect(tensorToken).toBeVisible();
    const color = await tensorToken.evaluate((el) => getComputedStyle(el).color);
    expect(color).not.toBe("rgb(204, 0, 0)");
    // The block is real math, not the quoted-source error state.
    await expect(page.locator(".katex-error")).toHaveCount(2);
  });

  test("the gnarly section's wide output scrolls inside its own container, never the body", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    // The alignat grid and the error block are the two widest new things on
    // the page; both own their overflow.
    const rowsOverflow = await page
      .locator("#derivation-alignat .derivation__rows")
      .evaluate((el) => getComputedStyle(el).overflowX);
    expect(rowsOverflow).toBe("auto");
    const errorOverflow = await page
      .locator(".figure-block--eq > .katex-error")
      .evaluate((el) => getComputedStyle(el).overflowX);
    expect(errorOverflow).toBe("auto");

    const bodyNeverScrolls = await page.evaluate(
      () => document.body.scrollWidth === document.body.clientWidth,
    );
    expect(bodyNeverScrolls).toBe(true);
  });

  // A phone-width column is narrower than most real derivations. Math is
  // wide content: it keeps its natural width and pans inside its own band,
  // the way code frames and tables do. What it must never do is break an
  // expression across lines — KaTeX splits every relation and binary
  // operator into its own `.base` run, so a formula left to wrap comes apart
  // at the `=`.
  test.describe("at a phone width", () => {
    test.use({ viewport: { width: 375, height: 800 } });

    test("a wide display block pans inside its band with the expression intact", async ({
      page,
    }) => {
      await page.goto(DEMO_PATH);
      const display = page
        .locator(".katex-display")
        .filter({ has: page.locator("annotation", { hasText: "a_{16} x_{16}" }) });
      await expect(display).toHaveCount(1);

      const box = await display.evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        overflowX: getComputedStyle(el).overflowX,
      }));
      expect(box.scrollWidth).toBeGreaterThan(box.clientWidth);
      expect(box.overflowX).toBe("auto");
      expect(await wrappedFormulas(display.locator(".katex"))).toBe(0);

      const bodyNeverScrolls = await page.evaluate(
        () => document.scrollingElement!.scrollWidth === document.documentElement.clientWidth,
      );
      expect(bodyNeverScrolls).toBe(true);
    });

    test("a derivation's grid pans as one unit, cells whole", async ({ page }) => {
      await page.goto(DEMO_PATH);
      const rows = page.locator("#derivation-exp .derivation__rows");

      const geometry = await rows.evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        overflowX: getComputedStyle(el).overflowX,
        rowWidths: Array.from(el.querySelectorAll(".derivation__row")).map(
          (row) => (row as HTMLElement).offsetWidth,
        ),
      }));
      expect(geometry.scrollWidth).toBeGreaterThan(geometry.clientWidth);
      expect(geometry.overflowX).toBe("auto");
      // Every row spans the grid's full track set, so the rows travel
      // together and the alignment columns hold at any scroll offset.
      for (const width of geometry.rowWidths) {
        expect(width).toBeCloseTo(geometry.scrollWidth, 0);
      }

      expect(
        await wrappedFormulas(page.locator("#derivation-exp .derivation__cell .katex")),
      ).toBe(0);

      const bodyNeverScrolls = await page.evaluate(
        () => document.scrollingElement!.scrollWidth === document.documentElement.clientWidth,
      );
      expect(bodyNeverScrolls).toBe(true);
    });

    test("the stacked view of a slide deck's math gets the same scroll", async ({ page }) => {
      await page.goto("/lecture/demo/slides-kitchen-sink");
      const rows = page.locator("#derivation-00-02 .derivation__rows");
      const geometry = await rows.evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        overflowX: getComputedStyle(el).overflowX,
      }));
      expect(geometry.scrollWidth).toBeGreaterThan(geometry.clientWidth);
      expect(geometry.overflowX).toBe("auto");
      expect(
        await wrappedFormulas(page.locator("#derivation-00-02 .derivation__cell .katex")),
      ).toBe(0);
    });
  });

  test("a mathless page ships no KaTeX CSS at all", async ({ page }) => {
    const cssBodies: string[] = [];
    page.on("response", async (res) => {
      if (res.request().resourceType() === "stylesheet") {
        cssBodies.push(await res.text().catch(() => ""));
      }
    });

    await page.goto("/");
    await expect(page.locator(".katex")).toHaveCount(0);

    const shipsKatexFont = cssBodies.some((css) => css.includes("KaTeX_Main"));
    expect(shipsKatexFont).toBe(false);
  });
});
