import { describe, it, expect } from "vitest";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkDirective from "remark-directive";
import remarkRehype from "remark-rehype";
import rehypeStringify from "rehype-stringify";
import { visit } from "unist-util-visit";
import type { Root } from "mdast";
import { remarkFigure } from "../src/remark-figure";
import { remarkMarginFootnotes } from "../src/remark-margin-footnotes";

async function renderHtml(source: string): Promise<string> {
  const processor = unified()
    .use(remarkParse)
    .use(remarkFigure)
    .use(remarkRehype)
    .use(rehypeStringify);
  const file = await processor.process(source);
  return String(file);
}

async function renderWithAside(source: string): Promise<string> {
  const processor = unified()
    .use(remarkParse)
    .use(remarkDirective)
    .use(remarkMarginFootnotes)
    .use(remarkFigure)
    .use(remarkRehype)
    .use(rehypeStringify);
  return String(await processor.process(source));
}

describe("remarkFigure", () => {
  it("upgrades a lone image paragraph to a <figure> and numbers it FIG 01 with no caption text", async () => {
    const html = await renderHtml("![a circle](/img/circle.png)");
    expect(html).toContain('<figure class="prose-figure">');
    expect(html).toContain('<img src="/img/circle.png" alt="a circle">');
    expect(html).toContain('<figcaption class="prose-figure__caption">');
    expect(html).toContain('<span class="prose-figure__number">FIG 01</span>');
    expect(html).not.toContain("prose-figure__caption-text");
  });

  it("renders a title attribute as a serif-italic caption alongside the FIG number, alt text untouched", async () => {
    const html = await renderHtml('![a circle](/img/circle.png "A circle, for scale")');
    expect(html).toContain('<figure class="prose-figure">');
    expect(html).toContain('<img src="/img/circle.png" alt="a circle" title="A circle, for scale">');
    expect(html).toContain('<span class="prose-figure__number">FIG 01</span>');
    expect(html).toContain(
      '<span class="prose-figure__caption-text">A circle, for scale</span>',
    );
  });

  it("numbers multiple figures in document order", async () => {
    const html = await renderHtml(
      ["![one](/img/a.png)", "", "text between", "", "![two](/img/b.png)"].join("\n"),
    );
    const numbers = [...html.matchAll(/prose-figure__number">([^<]+)</g)].map((m) => m[1]);
    expect(numbers).toEqual(["FIG 01", "FIG 02"]);
  });

  it("leaves an inline image mixed with text untouched", async () => {
    const html = await renderHtml("a circle ![a circle](/img/circle.png) mid-sentence");
    expect(html).not.toContain("<figure");
    expect(html).toContain("<p>a circle");
  });

  it("leaves a paragraph with two images untouched", async () => {
    const html = await renderHtml("![one](/img/a.png)![two](/img/b.png)");
    expect(html).not.toContain("<figure");
  });

  it("preserves hProperties an earlier plugin already set on the paragraph", async () => {
    function stampFirst() {
      return (tree: Root) => {
        visit(tree, "paragraph", (node) => {
          const data = node.data ?? (node.data = {});
          data.hProperties = { className: ["stamped"], id: "keep-me", dataFlag: "yes" };
        });
      };
    }
    const html = String(
      await unified()
        .use(remarkParse)
        .use(stampFirst)
        .use(remarkFigure)
        .use(remarkRehype)
        .use(rehypeStringify)
        .process("![a circle](/img/circle.png)"),
    );
    expect(html).toContain('class="stamped prose-figure"');
    expect(html).toContain('id="keep-me"');
    expect(html).toContain('data-flag="yes"');
  });
});

describe("remarkFigure — inside an aside", () => {
  const SOURCE = [
    "A paragraph.",
    "",
    ":::aside",
    '![in a note](/img/note.png "Captioned")',
    ":::",
    "",
    "![in the prose](/img/prose.png)",
  ].join("\n");

  it("leaves a captioned image inside a note as a plain image in BOTH copies", async () => {
    const html = await renderWithAside(SOURCE);
    expect((html.match(/note\.png/g) ?? []).length).toBe(2);
    expect(html).not.toContain('<figure class="prose-figure"><img src="/img/note.png"');
    expect(html).not.toContain("FIG 02");
  });

  it("keeps the page's real figures numbered from 01, unshifted by the note's images", async () => {
    const html = await renderWithAside(SOURCE);
    const numbers = [...html.matchAll(/prose-figure__number">([^<]+)</g)].map((m) => m[1]);
    expect(numbers).toEqual(["FIG 01"]);
    expect(html).toContain('<figure class="prose-figure"><img src="/img/prose.png"');
  });
});
