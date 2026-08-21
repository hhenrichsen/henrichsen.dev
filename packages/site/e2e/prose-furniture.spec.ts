import { test, expect } from "@playwright/test";
import { DEMO_PATH, FOOTNOTE_CHUNK_PATTERN } from "./helpers";

test.describe("admonitions", () => {
  test("renders the kind label and a color indicator for each kind", async ({ page }) => {
    await page.goto(DEMO_PATH);
    // `:::warning` keeps its directive name/class, but the displayed label
    // reads CAUTION.
    const labels: Record<string, string> = {
      note: "NOTE",
      tip: "TIP",
      warning: "CAUTION",
      danger: "DANGER",
    };
    for (const [kind, label] of Object.entries(labels)) {
      const admonition = page.locator(`.admonition--${kind}`);
      await expect(admonition).toBeVisible();
      await expect(admonition.locator(".admonition__dot")).toBeAttached();
      await expect(admonition.locator(".admonition__kind")).toHaveText(label);
    }
  });

  test("renders the optional custom title next to the kind label", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const tip = page.locator(".admonition--tip");
    await expect(tip.locator(".admonition__title")).toHaveText("Cache the expensive part");
  });

  test("caution/danger show a diagonal hazard-stripe band behind their header", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    for (const kind of ["warning", "danger"]) {
      const header = page.locator(`.admonition--${kind} .admonition__header`);
      const backgroundImage = await header.evaluate((el) => getComputedStyle(el).backgroundImage);
      expect(backgroundImage).toContain("gradient");
    }
    // note/tip stay quiet — no hazard band.
    const noteHeader = page.locator(".admonition--note .admonition__header");
    const noteBackground = await noteHeader.evaluate((el) => getComputedStyle(el).backgroundImage);
    expect(noteBackground).toBe("none");
  });

  test("danger's custom-title slot doubles as a secondary hazard label", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const danger = page.locator(".admonition--danger");
    await expect(danger.locator(".admonition__title")).toHaveText("Destructive");
  });

  test("the color dot's bounding-box center matches the kind label's, for every kind", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    for (const kind of ["note", "tip", "warning", "danger"]) {
      const header = page.locator(`.admonition--${kind} .admonition__header`);
      const [dotBox, kindBox] = await Promise.all([
        header.locator(".admonition__dot").boundingBox(),
        header.locator(".admonition__kind").boundingBox(),
      ]);
      expect(dotBox).not.toBeNull();
      expect(kindBox).not.toBeNull();
      const dotCenter = dotBox!.y + dotBox!.height / 2;
      const kindCenter = kindBox!.y + kindBox!.height / 2;
      expect(Math.abs(dotCenter - kindCenter)).toBeLessThan(1.5);
    }
  });

  test("the kind label and a custom title align in the header row", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const tip = page.locator(".admonition--tip .admonition__header");
    const [kindBox, titleBox] = await Promise.all([
      tip.locator(".admonition__kind").boundingBox(),
      tip.locator(".admonition__title").boundingBox(),
    ]);
    expect(kindBox).not.toBeNull();
    expect(titleBox).not.toBeNull();
    // Both runs' bounding-box centers should coincide: the header centers
    // its items (align-items: center) and pins both labels to one
    // font-size, so their line boxes — and therefore centers — match.
    const kindCenter = kindBox!.y + kindBox!.height / 2;
    const titleCenter = titleBox!.y + titleBox!.height / 2;
    expect(Math.abs(kindCenter - titleCenter)).toBeLessThan(1);
  });
});

test.describe("inline chips", () => {
  test("inline code and inline math get a chip background distinct from the paragraph", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const paragraph = page.locator(".e-content p", { hasText: "getColors()" });
    const code = paragraph.locator("code");
    const katex = paragraph.locator(".katex").first();

    const [paragraphBg, codeBg, katexBg] = await Promise.all([
      paragraph.evaluate((el) => getComputedStyle(el).backgroundColor),
      code.evaluate((el) => getComputedStyle(el).backgroundColor),
      katex.evaluate((el) => getComputedStyle(el).backgroundColor),
    ]);

    expect(codeBg).not.toBe(paragraphBg);
    expect(katexBg).not.toBe(paragraphBg);
  });

  test("a code-shell frame's own code keeps no chip background", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const frameCode = page.locator(".code-shell__code").first();
    const bg = await frameCode.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(bg).toBe("rgba(0, 0, 0, 0)");
  });
});

test.describe("derivation", () => {
  test("renders a header (id + step count) and one row per top-level align step", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const derivation = page.locator(".derivation").first();
    await expect(derivation).toBeVisible();
    await expect(derivation.locator(".derivation__id")).toContainText("04.03.1");
    await expect(derivation.locator(".derivation__count")).toHaveText("3 STEPS");

    const rows = derivation.locator(".derivation__row");
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0).locator(".derivation__label")).toHaveText("S1");
    await expect(rows.nth(1).locator(".derivation__label")).toHaveText("S2");
    await expect(rows.nth(2).locator(".derivation__label")).toHaveText("S3");
  });

  test("the matrix-carrying middle step didn't get split on the matrix's own row separator", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    // 3 steps, not 4 — proof the matrix row inside step 2 wasn't counted as
    // its own top-level step. Its two columns didn't split the row either.
    const derivation = page.locator(".derivation").first();
    await expect(derivation.locator(".derivation__row")).toHaveCount(3);
    await expect(derivation.locator(".derivation__row").nth(1).locator(".derivation__cell")).toHaveCount(2);
  });

  test("the final row is visually emphasized and carries the \\tag number", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const finalRow = page.locator(".derivation").first().locator(".derivation__row").last();
    await expect(finalRow).toHaveClass(/derivation__row--final/);
    await expect(finalRow.locator(".derivation__number")).toHaveText("(1)");
  });

  test("every row's alignment point lands on the same x, tall matrix row included", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const rows = page.locator(".derivation").first().locator(".derivation__row");
    const lefts: number[] = [];
    for (let i = 0; i < 3; i++) {
      const box = await rows.nth(i).locator(".derivation__cell").nth(1).boundingBox();
      expect(box).not.toBeNull();
      lefts.push(box!.x);
    }
    expect(Math.max(...lefts) - Math.min(...lefts)).toBeLessThanOrEqual(1);
  });

  test("an authored kind and id render, and uneven rows pad rather than shift", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const lemma = page.locator(".derivation").nth(1);
    await expect(lemma.locator(".derivation__id")).toHaveText("Lemma · 04.03.2");
    // Lowercase in the source; the uppercase register is CSS's, not the
    // plugin's — the authored string survives in the DOM.
    const transform = await lemma
      .locator(".derivation__header")
      .evaluate((el) => getComputedStyle(el).textTransform);
    expect(transform).toBe("uppercase");

    const rows = lemma.locator(".derivation__row");
    await expect(rows).toHaveCount(3);
    // The middle row has no annotation column of its own but still occupies
    // all four tracks.
    for (let i = 0; i < 3; i++) {
      await expect(rows.nth(i).locator(".derivation__cell")).toHaveCount(4);
    }
    const lefts: number[] = [];
    for (let i = 0; i < 3; i++) {
      const box = await rows.nth(i).locator(".derivation__cell").nth(1).boundingBox();
      lefts.push(box!.x);
    }
    expect(Math.max(...lefts) - Math.min(...lefts)).toBeLessThanOrEqual(1);
  });
});

