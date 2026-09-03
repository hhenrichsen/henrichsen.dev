import { describe, it, expect } from "vitest";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkDirective from "remark-directive";
import remarkRehype from "remark-rehype";
import rehypeStringify from "rehype-stringify";
import { remarkSurface, remarkSurfaceAgain } from "../src/remark-surface";
import { remarkTransclude } from "../src/remark-transclude";
import { SURFACES, stripSurfaces, surfaceClose, surfaceOpen } from "../src/surfaces";

async function render(source: string): Promise<string> {
  const processor = unified()
    .use(remarkParse)
    .use(remarkDirective)
    .use(remarkSurface)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeStringify, { allowDangerousHtml: true });
  return String(await processor.process(source));
}

describe("remarkSurface", () => {
  it("wraps a tagged region in a marker pair and keeps the body a sibling", async () => {
    const html = await render(":::presentation-only\nStage only.\n:::\n");
    expect(html).toContain(surfaceOpen(SURFACES.presentation));
    expect(html).toContain("<p>Stage only.</p>");
    expect(html).toContain(surfaceClose(SURFACES.presentation));
    expect(html).not.toContain("<div");
  });

  it("marks a notes-only region with its own surface", async () => {
    const html = await render(":::notes-only\nPage only.\n:::\n");
    expect(html).toContain(surfaceOpen(SURFACES.notes));
    expect(html).toContain(surfaceClose(SURFACES.notes));
  });

  it("leaves other container directives alone", async () => {
    const html = await render(":::warning\nCareful.\n:::\n");
    expect(html).not.toContain("data-surface");
  });
});

describe("stripSurfaces", () => {
  const html =
    `<p>a</p>${surfaceOpen(SURFACES.presentation)}<p>deck</p>${surfaceClose(SURFACES.presentation)}` +
    `${surfaceOpen(SURFACES.notes)}<p>page</p>${surfaceClose(SURFACES.notes)}<p>b</p>`;

  it("keeps the addressed surface and drops the other, markers included", () => {
    expect(stripSurfaces(html, SURFACES.presentation)).toBe(
      "<p>a</p><p>deck</p><p>b</p>",
    );
    expect(stripSurfaces(html, SURFACES.notes)).toBe("<p>a</p><p>page</p><p>b</p>");
  });

  it("leaves untagged HTML untouched", () => {
    expect(stripSurfaces("<p>a</p>", SURFACES.notes)).toBe("<p>a</p>");
  });
});

// Transclusion parses pulled prose after the first surface pass, so the
// configured pipeline runs remarkSurface again behind it.
describe("surface directives arriving by transclusion", () => {
  const SECTION = ":::presentation-only\nStage only.\n:::\n\nShared.\n";

  async function renderPipeline(source: string): Promise<string> {
    const processor = unified()
      .use(remarkParse)
      .use(remarkDirective)
      .use(remarkSurface)
      .use(remarkTransclude, {
        resolveSection: () => ({
          title: "Source",
          collection: "GUIDE",
          href: "/guides/src",
          markdown: SECTION,
        }),
        onWarning: () => {},
      })
      .use(remarkSurfaceAgain)
      .use(remarkRehype, { allowDangerousHtml: true })
      .use(rehypeStringify, { allowDangerousHtml: true });
    return String(await processor.process(source));
  }

  it("marks an embedded region so each surface can cut it", async () => {
    const html = await renderPipeline("![[src]]\n");
    expect(html).toContain(surfaceOpen(SURFACES.presentation));
    expect(html).toContain(surfaceClose(SURFACES.presentation));
    expect(stripSurfaces(html, SURFACES.notes)).not.toContain("Stage only.");
    expect(stripSurfaces(html, SURFACES.notes)).toContain("Shared.");
    expect(stripSurfaces(html, SURFACES.presentation)).toContain("Stage only.");
  });
});
