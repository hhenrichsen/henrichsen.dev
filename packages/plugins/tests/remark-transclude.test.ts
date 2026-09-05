import { describe, it, expect } from "vitest";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkDirective from "remark-directive";
import remarkRehype from "remark-rehype";
import rehypeStringify from "rehype-stringify";
import type { Root } from "hast";
import { remarkTransclude, type TranscludeOptions } from "../src/remark-transclude";
import { remarkWikilink } from "../src/remark-wikilink";
import { rehypeNumberedBlocks } from "../src/rehype-numbered-blocks";
import type { NumberedBlocksOptions } from "../src/rehype-numbered-blocks";
import { SITE_FIGURE_KINDS } from "./helpers";

const GRAFTING = [
  "A graft joins a cutting to another plant's roots.",
  "",
  "![[code-frames-demo]]",
].join("\n");

const SECTIONS: Record<string, ReturnType<NonNullable<TranscludeOptions["resolveSection"]>>> = {
  "garden-demo#Grafting": {
    href: "/guide/garden-demo#grafting",
    title: "Garden Demo",
    headingText: "Grafting",
    collection: "GUIDE",
    date: new Date("2026-08-20T00:00:00Z"),
    markdown: GRAFTING,
  },
};

async function render(source: string, options: TranscludeOptions = {}): Promise<string> {
  const processor = unified()
    .use(remarkParse)
    .use(remarkDirective)
    .use(remarkTransclude, {
      resolveSection: (slug, heading) => SECTIONS[heading ? `${slug}#${heading}` : slug],
      onWarning: () => {},
      ...options,
    })
    .use(remarkWikilink, {
      resolve: (slug) =>
        slug === "code-frames-demo"
          ? { href: "/blog/2026/code-frames-demo", title: "Code Frames Demo" }
          : undefined,
      onWarning: () => {},
    })
    .use(remarkRehype)
    .use(
      rehypeNumberedBlocks as unknown as (options: NumberedBlocksOptions) => (tree: Root) => void,
      { kinds: SITE_FIGURE_KINDS },
    )
    .use(rehypeStringify);
  return String(await processor.process(source));
}

async function warningsFor(source: string): Promise<string[]> {
  const warnings: string[] = [];
  await render(source, { onWarning: (message) => warnings.push(message) });
  return warnings;
}

const EXTERNAL = [
  ':::transclude{src="https://jvns.ca/post" site="jvns.ca" author="Julia Evans" title="Debugging" retrieved="2026-08-14" caption="Excerpt and provenance."}',
  "> The thing that is wrong is my mental model.",
  ":::",
].join("\n");

describe("remarkTransclude — internal embeds", () => {
  it("pulls the named section into a framed plate with its provenance footer", async () => {
    const html = await render("![[garden-demo#Grafting]]");
    expect(html).toContain('<figure class="transclude transclude--internal"');
    expect(html).toContain(">FROM THIS SITE</span>");
    expect(html).toContain(">Garden Demo § Grafting</span>");
    expect(html).toContain('<a class="transclude__open" href="/guide/garden-demo#grafting">');
    expect(html).toContain("A graft joins a cutting");
    expect(html).toContain(">GUIDE · 2026.08.20</span>");
    expect(html).toContain("AS OF 2026.08.20");
  });

  it("marks the plate body so pagefind does not index it twice", async () => {
    expect(await render("![[garden-demo#Grafting]]")).toContain(
      '<blockquote class="transclude__body" data-pagefind-ignore>',
    );
  });

  it("renders an embed inside the pulled section as a plain link, not a nested plate", async () => {
    const html = await render("![[garden-demo#Grafting]]");
    expect(html.match(/class="transclude transclude/g)).toHaveLength(1);
    expect(html).toContain('<a href="/blog/2026/code-frames-demo" class="garden-link">');
  });

  it("derives the version chip from the section's own text", async () => {
    const first = await render("![[garden-demo#Grafting]]");
    const second = await render("![[garden-demo#Grafting]]");
    const chip = /class="transclude__version">(V[0-9A-F]+)</.exec(first)?.[1];
    expect(chip).toMatch(/^V[0-9A-F]{4}$/);
    expect(second).toContain(`>${chip}<`);

    const changed = await render("![[garden-demo#Grafting]]", {
      resolveSection: () => ({ ...SECTIONS["garden-demo#Grafting"]!, markdown: "Different prose." }),
    });
    expect(changed).not.toContain(`>${chip}<`);
  });

  it("renders an unresolved embed as an incomplete plate and warns", async () => {
    const html = await render("![[nowhere#Nothing]]");
    expect(html).toContain('class="transclude transclude--unresolved"');
    expect(html).toContain('<span class="transclude__missing">nowhere</span>');
    expect(await warningsFor("![[nowhere#Nothing]]")).toEqual([
      expect.stringContaining("![[nowhere#Nothing]]"),
    ]);
  });

  it("leaves an embed that shares its paragraph with prose to the link pass", async () => {
    const html = await render("Text before ![[garden-demo#Grafting]] and after.");
    expect(html).not.toContain("transclude");
  });
});

describe("remarkTransclude — external directives", () => {
  it("renders the authored excerpt with its attribution and retrieved date", async () => {
    const html = await render(EXTERNAL);
    expect(html).toContain('<figure class="transclude transclude--external"');
    expect(html).toContain(">EXTERNAL</span>");
    expect(html).toContain(">jvns.ca</span>");
    expect(html).toContain('<a class="transclude__open" href="https://jvns.ca/post">↗ SOURCE</a>');
    expect(html).toContain(">Julia Evans</a>");
    expect(html).toContain("RETRIEVED 2026.08.14");
  });

  it("unwraps an authored blockquote rather than nesting two", async () => {
    const html = await render(EXTERNAL);
    expect(html).toContain(
      '<blockquote class="transclude__body" data-pagefind-ignore><p>The thing that is wrong',
    );
  });

  it("falls back to the src hostname when no site is named", async () => {
    const html = await render(
      ':::transclude{src="https://www.jvns.ca/post" retrieved="2026-08-14"}\n> x\n:::',
    );
    expect(html).toContain(">jvns.ca</span>");
  });

  it("shows a missing src or retrieved date instead of crashing", async () => {
    const html = await render(':::transclude{site="jvns.ca"}\n> x\n:::');
    expect(html).toContain('class="transclude transclude--unresolved"');
    expect(html).toContain('<span class="transclude__missing">↗ SOURCE</span>');
    expect(html).toContain('<span class="transclude__missing">RETRIEVED —</span>');
    const warnings = await warningsFor(':::transclude{site="jvns.ca"}\n> x\n:::');
    expect(warnings).toHaveLength(2);
  });
});

describe("transclusion plates in the numbering system", () => {
  it("numbers both kinds as REF, in document order, with anchors and caption lines", async () => {
    const html = await render(`![[garden-demo#Grafting]]\n\n${EXTERNAL}`);
    expect(html).toContain('id="ref-01"');
    expect(html).toContain('<a class="figure-number frame-number" href="#ref-01" data-pagefind-ignore>REF 01</a>');
    expect(html).toContain('id="ref-02"');
    expect(html).toContain('<a class="figure-number frame-number" href="#ref-02" data-pagefind-ignore>REF 02</a>');
    expect(html).toContain(
      '<span class="transclude__caption figure-number-line__caption">Excerpt and provenance.</span>',
    );
  });
});
