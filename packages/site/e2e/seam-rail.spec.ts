import { test, expect, type Page } from "@playwright/test";
import { DEMO_PATH } from "./helpers";

// The demo post's "Heading hierarchy" section carries two H3s, two H4s, and
// several paragraphs of prose — real height, unlike "Plain block, title
// only" (one short code block). Good known-tall/known-short pair for
// asserting the rail's blocks are sized from actual rendered content, not a
// uniform per-item slot.
async function sectionHeightForTitle(page: Page, title: string): Promise<number> {
  const section = page
    .locator(".seam-rail__panel .seam-rail__section")
    .filter({ has: page.locator(".seam-rail__label", { hasText: title }) })
    .first();
  const box = await section.boundingBox();
  expect(box).not.toBeNull();
  return box!.height;
}

test.describe("seam rail — desktop block geometry", () => {
  test("a section's collapsed block height tracks its actual word count, not a uniform per-item slot", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    await page.locator(".seam-rail.is-ready").waitFor();

    const shortHeight = await sectionHeightForTitle(page, "Plain block, title only");
    const tallHeight = await sectionHeightForTitle(page, "Heading hierarchy");

    // "Heading hierarchy" carries two H3s, two H4s, and several paragraphs;
    // "Plain block" is a title plus one short code block — a uniform-slot
    // rail would render these the same height, a proportional one won't.
    // The margin is a ratio, not a pixel gap: the whole map is fitted to the
    // viewport, so every block compresses as the page grows.
    expect(tallHeight).toBeGreaterThan(shortHeight * 1.3);
  });

  test("a near-empty section's block still clamps to the 24px floor, not a near-zero proportional sliver", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    await page.locator(".seam-rail.is-ready").waitFor();

    // The demo page carries ~17 top-level sections sharing one budget —
    // several (title-only code frames) have almost no prose, so their raw
    // word-count share would compute to a couple of pixels. The floor
    // keeps every one of them a usable target regardless.
    const heights = await page
      .locator(".seam-rail__panel .seam-rail__section")
      .evaluateAll((items) => items.map((el) => el.getBoundingClientRect().height));
    expect(heights.length).toBeGreaterThan(5);
    for (const h of heights) {
      expect(h).toBeGreaterThanOrEqual(23); // sub-pixel rounding slack
    }
    // And the floor has to actually be doing something — at least one
    // section should be sitting right at it, not comfortably above.
    expect(heights.some((h) => h <= 27)).toBe(true);
  });

  test("one bar segment per top-level section — children never get bars of their own", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    await page.locator(".seam-rail.is-ready").waitFor();

    const sections = await page.locator(".seam-rail__panel .seam-rail__section").count();
    const bars = await page.locator(".seam-rail__panel .seam-rail__bar").count();
    expect(bars).toBe(sections);
    await expect(page.locator(".seam-rail__panel .seam-rail__item .seam-rail__bar")).toHaveCount(0);
  });

  test("the current-position heat lands on the section containing the active heading, and passed sections read behind", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    await page.locator(".seam-rail.is-ready").waitFor();

    // Scroll-spy triggers on a 150px line from the viewport top — land the
    // heading itself just above that line so it's unambiguously current.
    const heading = page.locator("h2", { hasText: "Heading hierarchy" }).first();
    await heading.evaluate((el) => {
      const top = el.getBoundingClientRect().top + window.scrollY;
      window.scrollTo(0, top - 100);
    });
    await page.waitForTimeout(100);

    const currentLink = page
      .locator(".seam-rail__panel .seam-rail__link", { hasText: "Heading hierarchy" })
      .first();
    await expect(currentLink).toHaveAttribute("data-state", "current");
    await expect(currentLink).toHaveAttribute("aria-current", "true");

    // The bar's heat is a per-section zone: current section molten, passed
    // sections cooled, upcoming sections cold.
    const currentSection = page
      .locator(".seam-rail__panel .seam-rail__section")
      .filter({ has: page.locator(".seam-rail__label", { hasText: "Heading hierarchy" }) })
      .first();
    await expect(currentSection).toHaveAttribute("data-zone", "current");

    const behindSection = page
      .locator(".seam-rail__panel .seam-rail__section")
      .filter({ has: page.locator(".seam-rail__label", { hasText: "Plain block, title only" }) })
      .first();
    await expect(behindSection).toHaveAttribute("data-zone", "behind");

    const aheadSection = page
      .locator(".seam-rail__panel .seam-rail__section")
      .filter({ has: page.locator(".seam-rail__label", { hasText: "Section two, standalone" }) })
      .first();
    await expect(aheadSection).toHaveAttribute("data-zone", "ahead");
  });

  test("only one branch is open at a time, and it collapses when scrolling elsewhere", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    await page.locator(".seam-rail.is-ready").waitFor();

    const heading = page.locator("h3", { hasText: "Section one, first child" }).first();
    await heading.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 100));
    await page.waitForTimeout(100);

    // "Heading hierarchy" (top) and "Section one, first child" (its H3) —
    // exactly the current chain, nothing else.
    const openItems = page.locator(".seam-rail__panel .is-open");
    await expect(openItems).toHaveCount(2);

    const otherTop = page.locator(".seam-rail__panel .seam-rail__section", {
      hasText: "Section two, standalone",
    });
    await expect(otherTop).not.toHaveClass(/is-open/);
  });

  test("once sticky-engaged, the whole map fits the viewport — the last section is visible without scrolling to the page bottom", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    await page.locator(".seam-rail.is-ready").waitFor();

    await page.evaluate(() => window.scrollTo({ top: 2000, behavior: "instant" }));
    await page.waitForTimeout(250);

    const last = page.locator(".seam-rail__panel .seam-rail__section").last();
    const box = await last.boundingBox();
    const viewport = page.viewportSize()!;
    expect(box).not.toBeNull();
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
  });

  test("the return-to-top block shows the title alone at the top, ↑ TOP mark once scrolled", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    await page.locator(".seam-rail.is-ready").waitFor();

    const mark = page.locator(".seam-rail__home-mark");
    await expect(mark).toBeHidden();

    await page.evaluate(() => window.scrollTo({ top: 2000, behavior: "instant" }));
    await expect(mark).toBeVisible();

    // #top is the article element, which starts just below the site header —
    // the scroll settles near the top, not at exactly 0.
    await page.locator(".seam-rail__home").click();
    await page.waitForFunction(() => window.scrollY < 200);
    await expect(mark).toBeHidden();
  });

  test("no mobile edge strip renders at the desktop breakpoint", async ({ page }) => {
    await page.goto(DEMO_PATH);
    await page.locator(".seam-rail.is-ready").waitFor();
    await expect(page.locator(".seam-rail__edge")).toBeHidden();
    await expect(page.locator(".seam-rail__panel")).toBeVisible();
  });
});

test.describe("seam rail — no-JS fallback", () => {
  test("every heading at every level is a plain, fully expanded, non-proportional list", async ({
    browser,
  }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto(DEMO_PATH);

    // Nothing hidden: a deeply nested H4 is reachable without any script
    // running (the collapse mechanic is is-enhanced-gated).
    await expect(
      page.locator(".seam-rail__panel .seam-rail__label", { hasText: "Section one, first grandchild" }),
    ).toBeVisible();

    // Nothing proportional: collapsed block heights aren't JS-assigned, so
    // two leaf sections (no children of their own, so the "more rows
    // visible" effect of nothing-is-hidden doesn't apply) with very
    // different word counts still render at the same height — word count
    // never enters into it without JS. Both labels fit one line at the
    // rail width; no-JS labels wrap in full, so a wrapping label would
    // legitimately differ.
    const shortBox = await page
      .locator(".seam-rail__panel .seam-rail__section", { hasText: "Plain block, title only" })
      .boundingBox();
    const longerBox = await page
      .locator(".seam-rail__panel .seam-rail__section", { hasText: "Terminal session" })
      .boundingBox();
    expect(shortBox).not.toBeNull();
    expect(longerBox).not.toBeNull();
    expect(Math.abs(shortBox!.height - longerBox!.height)).toBeLessThan(4);

    await context.close();
  });
});

test.describe("seam rail — heading prefixes", () => {
  test("each heading level gets its own #-count mono prefix", async ({ page }) => {
    await page.goto(DEMO_PATH);

    const h2Anchor = page.locator("h2 .heading-anchor").first();
    await expect(h2Anchor).toHaveText("##");

    const h3Anchor = page.locator("h3 .heading-anchor").first();
    await expect(h3Anchor).toHaveText("###");

    const h4Anchor = page.locator("h4 .heading-anchor").first();
    await expect(h4Anchor).toHaveText("####");

    await expect(h2Anchor).toHaveCSS("font-family", /Ellograph/);
    // The prefix sits before the heading text in DOM/reading order.
    const order = await page.locator("h2", { hasText: "Plain block" }).first().evaluate((h) => {
      const anchor = h.querySelector(".heading-anchor")!;
      return anchor === h.firstElementChild;
    });
    expect(order).toBe(true);
  });
});

// Bug repro range: wider than the fiddle's mobile stack breakpoint (721px)
// and the edge strip's own no-JS/enhanced-narrow-form territory, but below
// the 1160px swap to the full desktop panel — the strip stays in its 34px
// edge-column form the whole way, and two things broke in it: the column
// itself could be forced wider than 34px, and (once `.post-body__inner`'s
// max-width cap kicked in, well before 1160px) the inherited `margin: 0
// auto` from Post.astro's base rule centered the whole rail+content box
// instead of leaving the strip flush against the true left edge.
test.describe("seam rail — intermediate width (narrow rail, pre-swap)", () => {
  test.use({ viewport: { width: 900, height: 900 } });

  test("the edge strip holds its pinned ~34px width and stays flush at the left edge, not drifting as the cap centers the box", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    await page.locator(".seam-rail.is-enhanced").waitFor();

    const edgeBox900 = await page.locator(".seam-rail__edge").boundingBox();
    expect(edgeBox900).not.toBeNull();
    expect(edgeBox900!.width).toBeCloseTo(34, 0);
    expect(edgeBox900!.x).toBeCloseTo(0, 0);

    // Widen within the same narrow-rail range (still short of the 1160px
    // swap) — a stable strip holds the same width and position; the
    // pre-fix bug let the box's own centering margin drag it rightward as
    // the free space past the cap grew.
    await page.setViewportSize({ width: 1100, height: 900 });
    await page.waitForTimeout(150);
    const edgeBox1100 = await page.locator(".seam-rail__edge").boundingBox();
    expect(edgeBox1100).not.toBeNull();
    expect(edgeBox1100!.width).toBeCloseTo(34, 0);
    expect(edgeBox1100!.x).toBeCloseTo(0, 0);
  });

  test("a fiddle's breakout never overlaps the edge strip in this range", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    await page.locator(".seam-rail.is-enhanced").waitFor();

    const edgeBox = await page.locator(".seam-rail__edge").boundingBox();
    const fiddleBox = await page.locator(".fiddle-figure").first().boundingBox();
    expect(edgeBox).not.toBeNull();
    expect(fiddleBox).not.toBeNull();
    // Left edge of the fiddle's breakout must land at or past the edge
    // strip's right edge — never inside it.
    expect(fiddleBox!.x).toBeGreaterThanOrEqual(edgeBox!.x + edgeBox!.width - 1);
  });

  test("the plate's title lands on the same left edge as the body's text (tangent line)", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    await page.locator(".seam-rail.is-enhanced").waitFor();

    // The plate band and body must share the same flush-left text edge at
    // intermediate widths (e.g. 900px, still short of the 1160px rail
    // swap), not just at the plate's own max-width.
    const plateBox = await page.locator(".post-plate__title").boundingBox();
    const bodyBox = await page.locator(".e-content > *").first().boundingBox();
    expect(plateBox).not.toBeNull();
    expect(bodyBox).not.toBeNull();
    expect(Math.abs(plateBox!.x - bodyBox!.x)).toBeLessThanOrEqual(1);
  });
});

test.describe("seam rail — mobile", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the edge strip is a structural column in the article grid, not a floating fixed element", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const edge = page.locator(".seam-rail__edge");
    await expect(edge).toBeVisible();

    // No labeled sidebar squeezed into mobile — just the edge column.
    await expect(page.locator(".seam-rail__panel")).toBeHidden();

    // The strip lives in the page grid: the rail is a grid column with
    // in-flow/sticky positioning, and the content column starts to its
    // right — nothing is position:fixed.
    const positions = await page.evaluate(() => ({
      rail: getComputedStyle(document.querySelector(".seam-rail")!).position,
      edge: getComputedStyle(document.querySelector(".seam-rail__edge")!).position,
      btn: getComputedStyle(document.querySelector(".seam-rail__edge-btn")!).position,
    }));
    expect(positions.rail).not.toBe("fixed");
    expect(positions.edge).not.toBe("fixed");
    expect(positions.btn).toBe("sticky");

    const edgeBox = await edge.boundingBox();
    const contentBox = await page.locator(".e-content").boundingBox();
    expect(edgeBox).not.toBeNull();
    expect(contentBox).not.toBeNull();
    expect(contentBox!.x).toBeGreaterThanOrEqual(edgeBox!.x + edgeBox!.width);

    // The content column is centered in the viewport — the strip's width
    // is mirrored on the right flank, not charged entirely to the left.
    const viewport = page.viewportSize()!;
    const leftMargin = contentBox!.x;
    const rightMargin = viewport.width - (contentBox!.x + contentBox!.width);
    expect(Math.abs(leftMargin - rightMargin)).toBeLessThan(3);
  });

  test("the edge strip measures exactly the pinned ~34px width before expansion, and the sheet still opens after", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    await page.locator(".seam-rail.is-enhanced").waitFor();

    const edgeBox = await page.locator(".seam-rail__edge").boundingBox();
    expect(edgeBox).not.toBeNull();
    expect(edgeBox!.width).toBeCloseTo(34, 0);

    await page.locator(".seam-rail__edge-btn").click();
    const sheet = page.locator(".seam-rail__sheet");
    await expect(sheet).toHaveAttribute("data-open", "true");
  });

  test("an article that fits the viewport drops the strip entirely; a longer one keeps it", async ({
    page,
  }) => {
    // A guest-lecture stub: a handful of headings and no body long enough to
    // scroll. Its column gives the sticky strip no travel, so a strip there
    // would ride the article instead of tracking it.
    await page.goto("/lecture/sb05/02---guest-lecture");
    const rail = page.locator(".seam-rail.is-enhanced");
    await rail.waitFor();
    await expect(rail).toHaveClass(/is-flat/);
    await expect(page.locator(".seam-rail__edge")).toBeHidden();
    const column = await rail.boundingBox();
    expect(column).not.toBeNull();
    expect(column!.height).toBeLessThanOrEqual(page.viewportSize()!.height);

    await page.goto(DEMO_PATH);
    await page.locator(".seam-rail.is-enhanced").waitFor();
    await expect(page.locator(".seam-rail")).not.toHaveClass(/is-flat/);
    await expect(page.locator(".seam-rail__edge")).toBeVisible();
  });

  test("the edge strip's segments fill the visible column height, not a token corner of it", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    await page.locator(".seam-rail.is-ready").waitFor();

    const barsBox = await page.locator(".seam-rail__edge-bars").boundingBox();
    const btnBox = await page.locator(".seam-rail__edge-btn").boundingBox();
    expect(barsBox).not.toBeNull();
    expect(btnBox).not.toBeNull();
    // Segments + the count/glyph chrome should occupy most of the strip;
    // before the fill-to-visible pass they topped out around 40% of it.
    expect(barsBox!.height).toBeGreaterThan(btnBox!.height * 0.7);
  });

  test("the edge strip carries per-section proportional segments, and tapping it opens the contents sheet", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    await page.locator(".seam-rail.is-ready").waitFor();

    // One mini segment per top-level section — the same map, compressed.
    const sections = await page.locator(".seam-rail__panel .seam-rail__section").count();
    await expect(page.locator(".seam-rail__edge-bar")).toHaveCount(sections);
    await expect(page.locator(".seam-rail__edge-bar[data-zone='current']")).toHaveCount(1);

    await page.locator(".seam-rail__edge-btn").click();
    const sheet = page.locator(".seam-rail__sheet");
    await expect(sheet).toHaveAttribute("data-open", "true");

    // The opened sheet is the full rail — proportional blocks + labels —
    // opened on the current section, with the position readout in its head.
    await expect(sheet.locator(".seam-rail__section")).not.toHaveCount(0);
    await expect(
      sheet.locator(".seam-rail__label", { hasText: "Plain block, title only" }),
    ).toBeVisible();
    await expect(sheet.locator(".seam-rail__link[data-state='current']").first()).toHaveText(
      /Plain block, title only/,
    );

    await page.keyboard.press("Escape");
    await expect(sheet).not.toHaveAttribute("data-open", "true");
  });

  test("a collapsed branch's headings are out of the tab order and out of the sheet's focus trap", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    await page.locator(".seam-rail.is-ready").waitFor();
    await page.locator(".seam-rail__edge-btn").click();
    const sheet = page.locator(".seam-rail__sheet");
    await expect(sheet).toHaveAttribute("data-open", "true");

    // Only the current branch is open, so at least one nested list is
    // collapsed — visually clipped by a 0fr grid row, which on its own
    // leaves its links tabbable.
    const collapsed = sheet.locator(".seam-rail__subwrap[inert]");
    await expect(collapsed.first()).toBeAttached();

    const reachable = await sheet.evaluate((el) => {
      const all = Array.from(el.querySelectorAll<HTMLElement>("a[href], button"));
      return {
        total: all.length,
        inert: all.filter((a) => a.closest("[inert]") !== null).length,
      };
    });
    expect(reachable.inert).toBeGreaterThan(0);
    expect(reachable.total).toBeGreaterThan(reachable.inert);

    // Tabbing through the trap only ever lands on non-inert rows.
    for (let i = 0; i < reachable.total; i++) {
      await page.keyboard.press("Tab");
      const insideInert = await page.evaluate(
        () => document.activeElement?.closest("[inert]") !== null,
      );
      expect(insideInert).toBe(false);
    }

    await page.keyboard.press("Escape");
    await expect(sheet).not.toHaveAttribute("data-open", "true");
  });

  test("tapping a heading in the sheet navigates and closes it", async ({ page }) => {
    await page.goto(DEMO_PATH);
    await page.locator(".seam-rail__edge-btn").click();
    const sheet = page.locator(".seam-rail__sheet");
    await expect(sheet).toHaveAttribute("data-open", "true");

    await sheet.locator(".seam-rail__link", { hasText: "Gnarly content" }).click();
    await expect(sheet).not.toHaveAttribute("data-open", "true");
    await expect(page).toHaveURL(/#gnarly-content$/);
  });

  test("without JS the contents render inline between the plate and the body, no edge strip", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      javaScriptEnabled: false,
      viewport: { width: 390, height: 844 },
    });
    const page = await context.newPage();
    await page.goto(DEMO_PATH);

    await expect(page.locator(".seam-rail__edge")).toBeHidden();
    const panel = page.locator(".seam-rail__panel");
    await expect(panel).toBeVisible();

    // The inline box sits above the article content in document flow.
    const panelBox = await panel.boundingBox();
    const contentBox = await page.locator(".e-content").boundingBox();
    expect(panelBox).not.toBeNull();
    expect(contentBox).not.toBeNull();
    expect(panelBox!.y + panelBox!.height).toBeLessThanOrEqual(contentBox!.y + 1);

    await context.close();
  });
});
