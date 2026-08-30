import { describe, expect, it } from "vitest";
import {
  countBlocks,
  describeSection,
  plainExcerpt,
  scanExternalLinks,
  scanSections,
  scanTransclusions,
} from "../src/markdown-scan";

describe("scanSections", () => {
  it("puts everything above the first heading in the lead", () => {
    const [lead, ...rest] = scanSections("Opening prose.\n\n## One\n\nUnder one.\n");
    expect(lead).toEqual({ depth: 0, text: "", slug: "", body: "Opening prose." });
    expect(rest.map((section) => section.slug)).toEqual(["one"]);
  });

  it("runs a section to the next heading of the same or shallower depth", () => {
    const sections = scanSections("## One\n\nA.\n\n### Nested\n\nB.\n\n## Two\n\nC.\n");
    const one = sections.find((section) => section.slug === "one");
    expect(one?.body).toBe("A.\n\n### Nested\n\nB.");
    expect(sections.find((section) => section.slug === "nested")?.body).toBe("B.");
    expect(sections.find((section) => section.slug === "two")?.body).toBe("C.");
  });

  it("slugs a heading the way a link to it is written", () => {
    const sections = scanSections("## Expressive Code\n\nA.\n");
    expect(sections[1]).toMatchObject({ depth: 2, text: "Expressive Code", slug: "expressive-code" });
  });

  it("reads a heading inside a code fence as code", () => {
    const sections = scanSections("Lead.\n\n```sh\n# not a heading\n```\n\n## Real\n\nA.\n");
    expect(sections.map((section) => section.slug)).toEqual(["", "real"]);
    expect(sections[0].body).toContain("# not a heading");
  });

  it("keeps the first of two headings that slug the same", () => {
    const sections = scanSections("## Same\n\nfirst\n\n## Same\n\nsecond\n");
    expect(sections).toHaveLength(2);
    expect(sections[1].body).toBe("first");
  });
});

describe("countBlocks", () => {
  it("separates prose from the blocks around it", () => {
    const counts = countBlocks(
      [
        "One paragraph.",
        "",
        "```ts\ncode\n```",
        "",
        "Another paragraph.",
        "",
        "- a\n- b",
        "",
        "| h |\n| - |",
        "",
        "![alt](/img/og.png)",
      ].join("\n"),
    );
    expect(counts).toMatchObject({
      paragraphs: 2,
      codeFrames: 1,
      lists: 1,
      tables: 1,
      figures: 1,
    });
  });

  it("names a container directive by what it renders as", () => {
    const counts = countBlocks(
      [
        ':::transclude{src="https://example.dev/a" retrieved="2026-01-01"}',
        "> quoted",
        ":::",
        "",
        "![[other#Section]]",
        "",
        ":::aside[Depth]",
        "A note.",
        ":::",
        "",
        ":::derivation",
        "x = 1",
        ":::",
      ].join("\n"),
    );
    expect(counts).toMatchObject({ plates: 2, notes: 1, derivations: 1, paragraphs: 0 });
  });
});

describe("describeSection", () => {
  it("names only what the section holds, singular at one", () => {
    expect(
      describeSection(2, {
        paragraphs: 3,
        codeFrames: 1,
        plates: 0,
        derivations: 0,
        notes: 0,
        lists: 0,
        tables: 0,
        figures: 0,
      }),
    ).toBe("H2 · 3 PARAGRAPHS · 1 CODE FRAME");
  });

  it("is the depth alone when the section holds nothing countable", () => {
    expect(
      describeSection(3, {
        paragraphs: 0,
        codeFrames: 0,
        plates: 0,
        derivations: 0,
        notes: 0,
        lists: 0,
        tables: 0,
        figures: 0,
      }),
    ).toBe("H3");
  });
});

describe("scanTransclusions", () => {
  it("reads the attributes and the authored body", () => {
    const [ref] = scanTransclusions(
      [
        "Before.",
        "",
        ':::transclude{src="https://jvns.ca/a/" site="jvns.ca" author="Julia Evans" retrieved="2026-08-14"}',
        "> A quoted sentence.",
        ":::",
        "",
        "After.",
      ].join("\n"),
    );
    expect(ref.attributes).toMatchObject({
      src: "https://jvns.ca/a/",
      site: "jvns.ca",
      author: "Julia Evans",
      retrieved: "2026-08-14",
    });
    expect(ref.body).toContain("A quoted sentence.");
  });

  it("finds nothing in a page that quotes nothing", () => {
    expect(scanTransclusions("Just prose.\n")).toEqual([]);
  });
});

describe("scanExternalLinks", () => {
  it("reads a link's destination and the text it was written as", () => {
    expect(scanExternalLinks("See [the zine](https://jvns.ca/zines/) for more.")).toEqual([
      { url: "https://jvns.ca/zines/", text: "the zine" },
    ]);
  });

  it("reads an autolink, which has no text of its own", () => {
    expect(scanExternalLinks("Source: <https://example.dev/a>")).toEqual([
      { url: "https://example.dev/a", text: "" },
    ]);
  });

  it("leaves internal links, mail links, and images alone", () => {
    const found = scanExternalLinks(
      "[a](/blog/x) [b](mailto:me@example.dev) ![c](https://example.dev/c.png)",
    );
    expect(found).toEqual([]);
  });

  it("keeps a link inside a code fence as code", () => {
    expect(scanExternalLinks("```md\n[a](https://example.dev/a)\n```\n")).toEqual([]);
  });

  it("drops a title attribute rather than reading it as part of the URL", () => {
    expect(scanExternalLinks('[a](https://example.dev/a "Title")')).toEqual([
      { url: "https://example.dev/a", text: "a" },
    ]);
  });
});

describe("plainExcerpt", () => {
  it("drops code, plates, and figures and keeps the prose", () => {
    const excerpt = plainExcerpt(
      ["A [[link|sentence]] with *emphasis*.", "", "```ts\ndropped\n```", "", "![alt](/img/a.png)"].join(
        "\n",
      ),
      200,
    );
    expect(excerpt).toBe("A sentence with emphasis.");
  });

  it("cuts at a word boundary and marks the cut", () => {
    const excerpt = plainExcerpt("alpha beta gamma delta epsilon", 14);
    expect(excerpt).toBe("alpha beta…");
  });

  it("leaves a short excerpt whole", () => {
    expect(plainExcerpt("Short enough.", 200)).toBe("Short enough.");
  });
});
