import { describe, it, expect } from "vitest";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkDirective from "remark-directive";
import remarkRehype from "remark-rehype";
import rehypeStringify from "rehype-stringify";
import { remarkMarginFootnotes } from "../src/remark-margin-footnotes";
import { rehypeTypeset } from "../src/rehype-typeset";

function processor(withTypeset = false) {
  const pipeline = unified().use(remarkParse).use(remarkDirective).use(remarkMarginFootnotes).use(remarkRehype);
  return (withTypeset ? pipeline.use(rehypeTypeset) : pipeline).use(rehypeStringify);
}

async function renderHtml(source: string, withTypeset = false): Promise<string> {
  return String(await processor(withTypeset).process(source));
}

const ASIDE = [
  "The paragraph the note annotates.",
  "",
  ":::aside",
  "On those ghosts of literature, there's been [some drama as of",
  "late](https://example.test/drama) — the short version, for anyone catching up.",
  "",
  "A second paragraph, so the note carries more than one block of prose.",
  ":::",
].join("\n");

const NAMED = [
  "A paragraph first.",
  "",
  ":::aside[On copyright]",
  "The body of a named note.",
  ":::",
].join("\n");

describe("remarkMarginFootnotes — inline marker", () => {
  it("attaches a mono sup anchor at the end of the preceding paragraph", async () => {
    const html = await renderHtml(ASIDE);
    expect(html).toContain(
      'The paragraph the note annotates.<sup class="footnote-marker" data-typeset-ignore="true">' +
        '<a class="footnote-marker__link" id="footnote-ref-1" href="#footnote-1" data-footnote="1">1</a>' +
        "</sup></p>",
    );
  });

  it("numbers markers per page in document order", async () => {
    const html = await renderHtml(
      ["First.", "", ":::aside", "One.", ":::", "", "Second.", "", ":::aside", "Two.", ":::"].join(
        "\n",
      ),
    );
    expect(html).toContain('id="footnote-ref-1" href="#footnote-1"');
    expect(html).toContain('id="footnote-ref-2" href="#footnote-2"');
    expect(html).toContain('id="footnote-1"');
    expect(html).toContain('id="footnote-2"');
  });

  it("restarts numbering for each file (the counter is per-transform)", async () => {
    const source = ["A paragraph.", "", ":::aside", "Only note.", ":::"].join("\n");
    const shared = processor();
    const first = String(await shared.process(source));
    const second = String(await shared.process(source));
    expect(second).toBe(first);
    expect(second).not.toContain("footnote-ref-2");
  });

  it("falls back to the start of the following paragraph when nothing precedes it", async () => {
    const html = await renderHtml([":::aside", "A leading note.", ":::", "", "After."].join("\n"));
    expect(html).toContain(
      '<p><sup class="footnote-marker" data-typeset-ignore="true">' +
        '<a class="footnote-marker__link" id="footnote-ref-1" href="#footnote-1" data-footnote="1">1</a>' +
        "</sup>After.</p>",
    );
  });

  it("skips a lone-image paragraph (remark-figure's input shape) when picking a host", async () => {
    const html = await renderHtml(
      ["Real prose.", "", "![alt](/a.png)", "", ":::aside", "A note.", ":::"].join("\n"),
    );
    expect(html).toContain("Real prose.<sup class=\"footnote-marker\"");
    expect(html).toContain('<p><img src="/a.png" alt="alt"></p>');
  });

  it("hosts a marker on a multi-image paragraph — only a LONE image is figure input", async () => {
    const html = await renderHtml(
      ["![one](/a.png)![two](/b.png)", "", ":::aside", "A note.", ":::"].join("\n"),
    );
    expect(html).toContain(
      '<img src="/b.png" alt="two"><sup class="footnote-marker" data-typeset-ignore="true">',
    );
  });

  it("leaves an unrelated directive name untouched, and generates no section", async () => {
    const html = await renderHtml([":::callout", "not an aside", ":::"].join("\n"));
    expect(html).not.toContain("footnote");
    expect(html).not.toContain("Footnotes");
  });
});

describe("remarkMarginFootnotes — margin note", () => {
  it("renders the body in place as a pagefind-ignored aside", async () => {
    const html = await renderHtml(ASIDE);
    expect(html).toContain(
      '<aside class="footnote-note" id="footnote-note-1" data-footnote-note="1" data-pagefind-ignore>',
    );
    expect(html).toContain('<div class="footnote-note__body">');
  });

  it("carries a dot, a number, and the card's dismiss control in its header", async () => {
    const html = await renderHtml(ASIDE);
    expect(html).toContain(
      '<div class="footnote-note__header"><span class="footnote-note__dot" aria-hidden="true"></span>' +
        '<span class="footnote-note__label"><span class="footnote-note__number">1</span></span>' +
        '<button type="button" class="footnote-note__dismiss" data-footnote-dismiss="true">' +
        "TAP TO DISMISS</button></div>",
    );
  });

  it("adds the name beside the number when the directive is labelled", async () => {
    const html = await renderHtml(NAMED);
    expect(html).toContain(
      '<span class="footnote-note__label"><span class="footnote-note__number">1</span>' +
        '<span class="footnote-note__name">On copyright</span></span>',
    );
  });

  it("doesn't consume the name paragraph as body content", async () => {
    const html = await renderHtml(NAMED);
    expect(html).not.toContain("<p>On copyright</p>");
    expect(html).toContain("The body of a named note.");
  });

  it("preserves multi-paragraph prose and links in the body", async () => {
    const html = await renderHtml(ASIDE);
    expect(html).toContain('<a href="https://example.test/drama">');
    expect(html).toMatch(/some drama as of\s*late<\/a>/);
    expect(html).toContain("A second paragraph");
  });
});

describe("remarkMarginFootnotes — collected section", () => {
  it("appends a Footnotes heading and one row per note after the last block", async () => {
    const html = await renderHtml(ASIDE);
    expect(html).toContain("<h2>Footnotes</h2>");
    expect(html.indexOf("<h2>Footnotes</h2>")).toBeGreaterThan(html.indexOf("footnote-note-1"));
    expect(html).toContain('<div class="footnotes">');
    expect(html).toContain('<div class="footnote" id="footnote-1">');
  });

  it("renders a right-rail number and a back link to the marker's own id", async () => {
    const html = await renderHtml(ASIDE);
    expect(html).toContain('<span class="footnote__number" aria-hidden="true">1</span>');
    expect(html).toContain(
      '<a class="footnote__back" href="#footnote-ref-1">↩ back to text</a>',
    );
  });

  it("renders the name as the row's title only when the note is named", async () => {
    const named = await renderHtml(NAMED);
    expect(named).toContain(
      '<div class="footnote__meta"><span class="footnote__name">On copyright</span>',
    );
    const unnamed = await renderHtml(ASIDE);
    expect(unnamed).toContain('<div class="footnote__meta"><a class="footnote__back"');
  });

  it("carries the full body — the indexed copy of the note's prose", async () => {
    const html = await renderHtml(ASIDE);
    const section = html.slice(html.indexOf('<div class="footnotes">'));
    expect(section).toContain('<a href="https://example.test/drama">');
    expect(section).toContain("A second paragraph");
    expect((section.match(/<p>/g) ?? []).length).toBe(2);
  });

  it("renders the body exactly twice across the page — margin note plus row", async () => {
    const html = await renderHtml(NAMED);
    expect((html.match(/The body of a named note\./g) ?? []).length).toBe(2);
  });
});

describe("remarkMarginFootnotes — no host paragraph on the page", () => {
  const HOSTLESS = ["# A heading", "", ":::aside", "A note with nowhere to anchor.", ":::"].join(
    "\n",
  );

  it("emits no marker at all", async () => {
    const html = await renderHtml(HOSTLESS);
    expect(html).not.toContain("footnote-marker");
    expect(html).not.toContain("footnote-ref-1");
  });

  it("drops the collected row's back-link rather than pointing at a missing id", async () => {
    const html = await renderHtml(HOSTLESS);
    expect(html).toContain('<div class="footnote" id="footnote-1">');
    expect(html).not.toContain("footnote__back");
    expect(html).toContain("A note with nowhere to anchor.");
  });

  it("still emits the back-link for a note that did find a host", async () => {
    const html = await renderHtml(ASIDE);
    expect(html).toContain('<a class="footnote__back" href="#footnote-ref-1">');
  });
});

describe("remarkMarginFootnotes — nested asides", () => {
  const NESTED = [
    "The outer paragraph.",
    "",
    ":::aside[Outer]",
    "Outer body.",
    "",
    ":::aside[Inner]",
    "Inner body.",
    ":::",
    ":::",
  ].join("\n");

  it("flattens a nested aside to plain content — no second note, no second marker", async () => {
    const html = await renderHtml(NESTED);
    expect(html).not.toContain("footnote-ref-2");
    expect(html).not.toContain('id="footnote-2"');
    expect((html.match(/footnote-marker__link/g) ?? []).length).toBe(1);
  });

  it("renders the nested body identically in the margin note and the collected row", async () => {
    const html = await renderHtml(NESTED);
    expect((html.match(/Inner body\./g) ?? []).length).toBe(2);
    expect((html.match(/Outer body\./g) ?? []).length).toBe(2);
    expect((html.match(/footnote-note__header/g) ?? []).length).toBe(1);
  });
});

describe("remarkMarginFootnotes — rehypeTypeset interaction", () => {
  const QUOTED = [
    "A paragraph.",
    "",
    ':::aside[On "quoting"]',
    'She said "no" twice -- and meant it.',
    ":::",
  ].join("\n");

  it("curls quotes and converts dashes inside both renders of the body", async () => {
    const html = await renderHtml(QUOTED, true);
    expect((html.match(/She said “no” twice – and meant it\./g) ?? []).length).toBe(2);
    expect(html).not.toContain('"no"');
  });

  it("leaves the marker's own chrome alone", async () => {
    const html = await renderHtml(QUOTED, true);
    expect(html).toContain(
      '<sup class="footnote-marker" data-typeset-ignore="true">' +
        '<a class="footnote-marker__link" id="footnote-ref-1" href="#footnote-1" data-footnote="1">1</a>' +
        "</sup>",
    );
  });

  it("is stable when rehypeTypeset runs twice over the same tree", async () => {
    const once = await renderHtml(QUOTED, true);
    const twice = String(
      await unified()
        .use(remarkParse)
        .use(remarkDirective)
        .use(remarkMarginFootnotes)
        .use(remarkRehype)
        .use(rehypeTypeset)
        .use(rehypeTypeset)
        .use(rehypeStringify)
        .process(QUOTED),
    );
    expect(twice).toBe(once);
  });
});
