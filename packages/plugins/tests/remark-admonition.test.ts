import { describe, it, expect } from "vitest";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkDirective from "remark-directive";
import remarkRehype from "remark-rehype";
import rehypeStringify from "rehype-stringify";
import { remarkAdmonition } from "../src/remark-admonition";

async function renderHtml(source: string): Promise<string> {
  const processor = unified()
    .use(remarkParse)
    .use(remarkDirective)
    .use(remarkAdmonition)
    .use(remarkRehype)
    .use(rehypeStringify);
  const file = await processor.process(source);
  return String(file);
}

describe("remarkAdmonition", () => {
  it.each([
    ["note", "NOTE"],
    ["tip", "TIP"],
    ["warning", "CAUTION"],
    ["danger", "DANGER"],
    ["info", "INFO"],
  ])("renders a :::%s directive with the %s kind label and indicator", async (name, label) => {
    const html = await renderHtml([`:::${name}`, "Body prose.", ":::"].join("\n"));
    expect(html).toContain(`class="admonition admonition--${name}"`);
    expect(html).toContain(`data-kind="${name}"`);
    expect(html).toContain('<span class="admonition__dot"');
    expect(html).toContain(`<span class="admonition__kind">${label}</span>`);
    expect(html).toContain('<div class="admonition__body">');
    expect(html).toContain("Body prose.");
  });

  it("supports an optional custom title", async () => {
    const html = await renderHtml([":::note[Custom title]", "Body prose.", ":::"].join("\n"));
    expect(html).toContain('<span class="admonition__title">Custom title</span>');
    expect((html.match(/Custom title/g) ?? []).length).toBe(1);
  });

  it("omits the title span when no custom title is given", async () => {
    const html = await renderHtml([":::tip", "Body prose.", ":::"].join("\n"));
    expect(html).not.toContain("admonition__title");
  });

  it("leaves an unrelated directive name untouched", async () => {
    const html = await renderHtml([":::aside", "not a callout", ":::"].join("\n"));
    expect(html).not.toContain("admonition");
  });
});
