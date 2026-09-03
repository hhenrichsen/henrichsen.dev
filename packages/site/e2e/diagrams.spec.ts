import { test, expect } from "@playwright/test";

// A ```mermaid fence is rendered to SVG by a pre-Astro build stage
// (packages/plugins/scripts/render-diagrams.ts) and inlined into the page, so
// the diagram is present with no script and follows the theme toggle live.
// The demo page is draft-only and only reachable because
// playwright.config.ts builds with INCLUDE_DRAFTS=1.
const DIAGRAM_PATH = "/blog/2026/code-frames-demo";

test.describe("diagrams", () => {
  test("the SVG is in the served HTML, before any script runs", async ({ request }) => {
    const html = await (await request.get(DIAGRAM_PATH)).text();
    expect(html).toContain('class="prose-diagram"');
    expect(html.match(/<svg /g) ?? []).not.toHaveLength(0);
    expect(html).toContain("var(--dia-node-fill)");
    expect(html).not.toContain("mermaid.min.js");
  });

  test("every diagram is sized by its viewBox alone", async ({ page }) => {
    await page.goto(DIAGRAM_PATH);
    const roots = page.locator(".prose-diagram__canvas > svg");
    await expect(roots).toHaveCount(3);
    for (const svg of await roots.all()) {
      await expect(svg).toHaveAttribute("viewBox", /\d/);
      expect(await svg.getAttribute("width")).toBeNull();
      expect(await svg.getAttribute("height")).toBeNull();
    }
  });

  test("the two flowcharts keep separate element ids", async ({ page }) => {
    await page.goto(DIAGRAM_PATH);
    const ids = await page.evaluate(() =>
      [...document.querySelectorAll(".prose-diagram__canvas > svg")].map((svg) =>
        [...svg.querySelectorAll("[id]")].map((el) => el.id),
      ),
    );
    const flat = ids.flat();
    expect(new Set(flat).size).toBe(flat.length);
    expect(ids[0]!.length).toBeGreaterThan(1);
  });

  test("each diagram joins the numbering as DIA, with its caption on the line", async ({
    page,
  }) => {
    await page.goto(DIAGRAM_PATH);
    const chips = page.locator('.e-content .figure-number[href^="#dia-"]');
    await expect(chips).toHaveText(["DIA 01", "DIA 02", "DIA 03"]);
    await expect(page.locator("#dia-01 .figure-number-line__caption")).toHaveText(
      "The backend is the piece under discussion.",
    );
    await expect(page.locator("#dia-01 .figure-number-line__rule")).toHaveCount(1);
  });

  test("the node under discussion is marked hot", async ({ page }) => {
    await page.goto(DIAGRAM_PATH);
    const hot = page.locator("#dia-01 .node.hot rect").first();
    const plain = page.locator("#dia-01 .node:not(.hot) rect").first();
    expect(await hot.evaluate((el) => getComputedStyle(el).stroke)).not.toBe(
      await plain.evaluate((el) => getComputedStyle(el).stroke),
    );
    expect(await hot.evaluate((el) => getComputedStyle(el).strokeWidth)).toBe("2px");
  });

  // Playwright's default color scheme is LIGHT, so mocha has to be asked for.
  test("one artifact serves both themes", async ({ page }) => {
    const nodeFill = () =>
      page
        .locator("#dia-01 .node rect")
        .first()
        .evaluate((el) => getComputedStyle(el).fill);

    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(DIAGRAM_PATH);
    await expect(page.locator("html")).not.toHaveClass(/light/);
    const mocha = await nodeFill();

    await page.evaluate(() => document.documentElement.classList.add("light"));
    const latte = await nodeFill();

    expect(mocha).not.toBe(latte);
    for (const value of [mocha, latte]) {
      expect(value).toMatch(/^rgb/);
    }
  });
});
