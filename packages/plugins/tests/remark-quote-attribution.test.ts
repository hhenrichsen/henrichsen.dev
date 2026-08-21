import { describe, it, expect } from "vitest";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import rehypeStringify from "rehype-stringify";
import { remarkQuoteAttribution } from "../src/remark-quote-attribution";

async function renderHtml(source: string): Promise<string> {
  const processor = unified()
    .use(remarkParse)
    .use(remarkQuoteAttribution)
    .use(remarkRehype)
    .use(rehypeStringify);
  const file = await processor.process(source);
  return String(file);
}

describe("remarkQuoteAttribution", () => {
  it("restructures the soft-break form into a body + footer, link intact", async () => {
    const source = [
      '> "This incident involves actually a team of agents."',
      "> -- Eric Wallace, Alignment and Security Research at OpenAI,",
      '>    "[Black Hat USA 2026](https://example.test/talk)"',
    ].join("\n");
    const html = await renderHtml(source);

    expect(html).toContain("<blockquote>");
    expect(html).toContain('<footer class="quote__attribution">');
    expect(html).toContain("Eric Wallace");
    expect(html).toContain('<a href="https://example.test/talk">Black Hat USA 2026</a>');
    expect(html).not.toMatch(/--\s*Eric Wallace/);
    expect(html).not.toContain("—Eric Wallace");
  });

  it("restructures the hard-break form (trailing double-space -> break node)", async () => {
    const source = [
      '> "A quote whose line ends in two spaces."  ',
      "> -- Jane Doe",
    ].join("\n");
    const html = await renderHtml(source);

    expect(html).toContain('<footer class="quote__attribution">');
    expect(html).toContain("Jane Doe");
    expect(html).not.toContain("<br>");
    expect(html).not.toMatch(/--\s*Jane Doe/);
  });

  it("restructures the separate-paragraph form", async () => {
    const source = [
      '> "Short quote."',
      ">",
      "> -- Jane Doe, Somewhere",
    ].join("\n");
    const html = await renderHtml(source);

    expect(html).toContain('<footer class="quote__attribution">');
    expect(html).toContain("Jane Doe, Somewhere");
    expect((html.match(/<p>/g) ?? []).length).toBe(1);
  });

  it("keeps the whole attribution in one span, so it wraps as a single inline run", async () => {
    const source = [
      '> "A quote."',
      "> -- Eric Wallace, Alignment and Security Research at OpenAI, ",
      ">    [Black Hat USA 2026](https://example.test/talk), and more after it",
    ].join("\n");
    const html = await renderHtml(source);

    expect(html).toContain(
      '<footer class="quote__attribution"><span class="quote__attribution-text">',
    );
    const footer = html.slice(html.indexOf("<footer"), html.indexOf("</footer>"));
    expect((footer.match(/<span class="quote__attribution-text">/g) ?? []).length).toBe(1);
    expect(footer).toContain("Eric Wallace");
    expect(footer).toContain("and more after it");
    expect(footer).toContain('<a href="https://example.test/talk">');
    expect(footer).toMatch(/^<footer class="quote__attribution"><span[^>]*>.*<\/span>$/s);
  });

  it("leaves a blockquote with no attribution line untouched", async () => {
    const source = ['> "Just a quote, nothing more."'].join("\n");
    const html = await renderHtml(source);
    expect(html).not.toContain("quote__attribution");
    expect(html).not.toContain("<footer");
  });

  it("leaves a mid-text -- (not at a line start) alone for rehypeTypeset to dashify", async () => {
    const source = ["> the score was 10--12 at halftime"].join("\n");
    const html = await renderHtml(source);
    expect(html).not.toContain("quote__attribution");
    expect(html).toContain("10--12");
  });
});
