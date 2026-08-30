import { test, expect } from "@playwright/test";
import { DEMO_PATH } from "./helpers";

// The demo post's "Gnarly content" section carries an em dash and a
// possessive apostrophe in the same paragraph that introduces a code-shell
// frame with straight quotes — one page exercises both the transform and
// the exclusion contract.
const PROSE_PARAGRAPH_TEXT =
  "the raw-HTML-node escaping spike this component's emission strategy depends on";

test.describe("rehypeTypeset — rendered prose", () => {
  test("post prose shows curly quotes and a hair-spaced em dash", async ({ page }) => {
    await page.goto(DEMO_PATH);

    const paragraph = page.locator(".e-content p", { hasText: "Gnarly content escaping spike" });
    // Fall back to a broader match in case the heading text bleeds into the
    // locator's hasText scan differently across Playwright versions.
    const target = (await paragraph.count()) > 0
      ? paragraph
      : page.locator(".e-content p", { hasText: "raw-HTML-node escaping spike" });

    await expect(target).toContainText("component’s emission strategy");
    await expect(target).toContainText("backticks — the raw-HTML-node");
    // Playwright's text matchers collapse whitespace, so this only proves
    // the em dash glyph survived — the hair-space flanking is a DOM-level
    // detail confirmed by the plugin's own unit tests, not visually
    // observable through a whitespace-collapsed assertion.
    await expect(target).not.toContainText("component's emission");
  });

  test("a backlink quote carries the typography of the page it was cut from", async ({ page }) => {
    await page.goto("/guide/garden-demo");
    const quote = page.locator(".backlinks__quote");
    await expect(quote).toContainText("target’s own title");
    await expect(quote).not.toContainText("target's own title");
  });

  test("a code-shell frame on the same page keeps straight quotes", async ({ page }) => {
    await page.goto(DEMO_PATH);

    const gnarlyCode = page.locator(".code-shell code", { hasText: "data-x" });
    await expect(gnarlyCode).toContainText(`'a & b "c"'`);
  });

  test("a quote right after a link's closing tag renders the closing glyph, not opening", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);

    // Attribution authoring shape: `"[Black Hat USA 2026 talk](url)"` — the
    // closing `"` is the first character of its own text node, right after
    // </a>, with no preceding sibling text in that node to check. Needs
    // cross-node context (rehype-typeset.ts's PrevCharBox) to render ” and
    // not default to opening context (“).
    const footer = page.locator(".quote__attribution");
    const raw = await footer.evaluate((el) => el.textContent ?? "");
    // The source line-wraps mid-attribution, so textContent carries a raw
    // newline where the rendered line breaks — collapse it before matching.
    const text = raw.replace(/\s+/g, " ");
    expect(text).toContain("Black Hat USA 2026 talk”");
    expect(text).not.toContain("Black Hat USA 2026 talk“");
  });

  test("heading text resolves text-wrap: balance, body paragraphs resolve text-wrap: pretty", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);

    const headingWrap = await page
      .locator(".e-content .heading-text")
      .first()
      .evaluate((el) => getComputedStyle(el).textWrap);
    expect(headingWrap).toBe("balance");

    const paragraphWrap = await page
      .locator(".e-content p")
      .first()
      .evaluate((el) => getComputedStyle(el).textWrap);
    expect(paragraphWrap).toBe("pretty");
  });
});

test.describe("rehypeTypeset — pagefind interaction", () => {
  interface PagefindSearchResult {
    id: string;
    data(): Promise<{ url: string; excerpt: string }>;
  }

  interface PagefindSearchResponse {
    results: PagefindSearchResult[];
  }

  interface PagefindApi {
    init(): Promise<void>;
    search(query: string | null): Promise<PagefindSearchResponse>;
  }

  test("a straight-quote query still finds a term the index stored curly-quoted", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);

    const urls = await page.evaluate(async () => {
      // @ts-expect-error pagefind.js is a generated build artifact with no
      // published type declarations.
      const pagefind = (await import("/pagefind/pagefind.js")) as PagefindApi;
      await pagefind.init();
      const response = await pagefind.search("component's emission strategy");
      const entries = await Promise.all(response.results.map((r) => r.data()));
      return entries.map((e) => e.url);
    });

    const paths = urls.map((url) => new URL(url, "http://example.test").pathname);
    // This is the exact scenario rehype-typeset.ts's design doc flags as a
    // known risk: pagefind tokenizes the built (curly-quoted) HTML, so a
    // reader's straight-quote query may not match "component's" as
    // rendered ("component’s"). If this assertion starts failing, that's
    // the risk materializing — report it, don't quietly loosen the
    // assertion to paper over a real search regression.
    expect(paths.some((p) => p.includes("code-frames-demo"))).toBe(true);
  });
});
