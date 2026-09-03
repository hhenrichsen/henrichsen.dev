import { describe, it, expect } from "vitest";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import rehypeStringify from "rehype-stringify";
import { remarkMermaid, idPrefix } from "../src/remark-mermaid";
import { diagramHash, parseDiagramMeta } from "../src/diagrams/block";
import type { DiagramManifest } from "../src/diagrams/block";
import { ID_PLACEHOLDER } from "../src/diagrams/theme";

const SOURCE = "flowchart LR\n  a --> b";
const HASH = diagramHash(SOURCE);
const ARTIFACT = `<svg id="${ID_PLACEHOLDER}root"><rect fill="var(--dia-node-fill)"/></svg>`;

const MANIFEST: DiagramManifest = { version: 1, entries: { [HASH]: { src: "a.svg" } } };

async function render(
  source: string,
  manifest: DiagramManifest | null = MANIFEST,
  required = true,
): Promise<string> {
  const processor = unified()
    .use(remarkParse)
    .use(remarkMermaid, { manifest, required, readArtifact: () => ARTIFACT })
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeStringify, { allowDangerousHtml: true });
  return String(await processor.process(source));
}

function fence(meta = "", body = SOURCE): string {
  return `\`\`\`mermaid${meta ? " " + meta : ""}\n${body}\n\`\`\`\n`;
}

describe("remarkMermaid", () => {
  it("inlines the cached SVG inside a numbered figure", async () => {
    const html = await render(fence());
    expect(html).toContain('<figure class="prose-diagram">');
    expect(html).toContain('<div class="prose-diagram__canvas" data-pagefind-ignore>');
    expect(html).toContain("<svg id=");
    expect(html).toContain("var(--dia-node-fill)");
  });

  it("carries the fence caption into the figure's own caption element", async () => {
    const html = await render(fence('caption="How it flows"'));
    expect(html).toContain(
      '<figcaption class="prose-diagram__caption">How it flows</figcaption>',
    );
  });

  it("gives two copies of one diagram on a page separate ids", async () => {
    const html = await render(fence() + "\n" + fence());
    expect(html).toContain(`id="${idPrefix(HASH, 0)}root"`);
    expect(html).toContain(`id="${idPrefix(HASH, 1)}root"`);
    expect(html).not.toContain(ID_PLACEHOLDER);
  });

  it("labels each occurrence from its own fence meta, not the shared artifact", async () => {
    const html = await render(
      fence('title="First name"') + "\n" + fence('title="Second name"'),
    );
    expect(html).toContain(`<title id="${idPrefix(HASH, 0)}title">First name</title>`);
    expect(html).toContain(`<title id="${idPrefix(HASH, 1)}title">Second name</title>`);
  });

  it("leaves an unlabelled fence without an accessible name", async () => {
    const html = await render(fence());
    expect(html).not.toContain("<title");
    expect(html).not.toContain("aria-labelledby");
  });

  it("fails the build when a required artifact is missing", async () => {
    await expect(render(fence("", "graph TD\n  x --> y"))).rejects.toThrow(
      /Missing diagram artifact/,
    );
  });

  it("leaves the fence alone when artifacts are not required", async () => {
    const html = await render(fence(), null, false);
    expect(html).toContain("<code class=\"language-mermaid\">");
  });

  it("ignores a fence in another language", async () => {
    const html = await render("```ts\nconst a = 1;\n```\n");
    expect(html).not.toContain("prose-diagram");
  });
});

describe("parseDiagramMeta", () => {
  it("keeps a quoted value whole", () => {
    expect(parseDiagramMeta('title="Request path" caption="a, b"')).toEqual({
      title: "Request path",
      caption: "a, b",
    });
  });

  it("returns nothing for a bare fence", () => {
    expect(parseDiagramMeta(null)).toEqual({});
  });
});

describe("diagramHash", () => {
  it("addresses by source alone, so one artifact serves every occurrence", () => {
    expect(diagramHash(SOURCE)).toBe(diagramHash(SOURCE));
    expect(diagramHash(SOURCE)).not.toBe(diagramHash(SOURCE + "\n  b --> c"));
  });
});
