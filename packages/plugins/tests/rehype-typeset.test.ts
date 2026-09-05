import { describe, it, expect } from "vitest";
import { unified } from "unified";
import { fromHtml } from "hast-util-from-html";
import { toHtml } from "hast-util-to-html";
import {
  rehypeTypeset,
  typesetText,
  type RehypeTypesetOptions,
} from "../src/rehype-typeset";

// Routed through a real unified() processor rather than calling the
// attacher directly — that's the only way to invoke a unified Plugin
// without fighting its `this: Processor` typing, and it exercises the
// plugin the same way astro.config.mjs's rehypePlugins pipeline does.
// hast-util-from-html and hast-util-to-html each nest their own duplicate
// copy of @types/hast (a hoisting artifact, not a real structural
// mismatch), so the tree crosses those boundaries as unknown.
// The exclusion vocabulary the site preset supplies (astro.config.mjs).
const SITE_EXCLUSIONS: RehypeTypesetOptions = {
  excludeClasses: ["transclude__head", "transclude__foot"],
  excludeClassPrefixes: ["code-shell", "fiddle", "mc-", "terminal", "derivation__"],
};

function transform(html: string, options?: RehypeTypesetOptions): string {
  const tree = fromHtml(html, { fragment: true });
  const result = unified()
    .use(rehypeTypeset, { ...SITE_EXCLUSIONS, ...options })
    .runSync(tree as never);
  return toHtml(result as Parameters<typeof toHtml>[0]);
}

describe("rehypeTypeset — smart quotes", () => {
  it("converts a plain apostrophe (don't)", () => {
    expect(transform("<p>don't</p>")).toBe("<p>don’t</p>");
  });

  it("converts a plain apostrophe (it's)", () => {
    expect(transform("<p>it's fine</p>")).toBe("<p>it’s fine</p>");
  });

  it("converts a possessive apostrophe (Hunter's)", () => {
    expect(transform("<p>Hunter's site</p>")).toBe("<p>Hunter’s site</p>");
  });

  it("converts a trailing possessive apostrophe (James')", () => {
    expect(transform("<p>James' hat</p>")).toBe("<p>James’ hat</p>");
  });

  it("converts a decade abbreviation to a right single quote ('90s)", () => {
    expect(transform("<p>the '90s were wild</p>")).toBe("<p>the ’90s were wild</p>");
  });

  it("converts nested double/single quotes", () => {
    expect(transform("<p>she said 'no' twice</p>")).toBe(
      "<p>she said ‘no’ twice</p>",
    );
  });

  it("wraps a whole sentence in curly double quotes", () => {
    expect(transform(`<p>"she said 'no' twice"</p>`)).toBe(
      '<p><span class="pull-double">“</span>she said ‘no’ twice”</p>',
    );
  });

  it("treats a quote after a comma as closing, not opening", () => {
    expect(transform('<p>"Well," she said.</p>')).toBe(
      '<p><span class="pull-double">“</span>Well,” she said.</p>',
    );
  });

  it("treats a quote adjacent to parens as opening", () => {
    expect(transform('<p>(the "value")</p>')).toBe("<p>(the “value”)</p>");
  });

  it("falls through digit-adjacent quotes to the standard closing rule, not prime marks", () => {
    expect(transform(`<p>6'2", 13"</p>`)).toBe("<p>6’2”, 13”</p>");
  });

  it("can be disabled via options", () => {
    expect(transform("<p>don't</p>", { smartQuotes: false })).toBe("<p>don't</p>");
  });

  it("is idempotent", () => {
    const once = transform("<p>\"she said 'no' twice\"</p>");
    const twice = transform(once);
    expect(twice).toBe(once);
  });
});

describe("rehypeTypeset — cross-node quote context", () => {
  it("closes a quote that is the first character of the text node right after a link", () => {
    const out = transform('<p>"<a href="/x">Black Hat USA 2026</a>"</p>');
    expect(out).toBe(
      '<p><span class="pull-double">“</span><a href="/x">Black Hat <span class="small-caps">USA</span> 2026</a>”</p>',
    );
  });

  it("closes a quote that is the first character of the text node right after <em>", () => {
    const out = transform("<p><em>emphasis</em>'s aside\"</p>");
    expect(out).toBe("<p><em>emphasis</em>’s aside”</p>");
  });

  it("carries context across two text nodes split by an inert inline element", () => {
    const out = transform("<p>abc<br>\"def</p>");
    expect(out).toBe("<p>abc<br>”def</p>");
  });

  it("treats a skipped subtree's own trailing text as context for the quote after it", () => {
    const out = transform('<p>run <code>it()</code>"quoted"</p>');
    expect(out).toBe('<p>run <code>it()</code>”quoted”</p>');
  });

  it("ignores a comment before an opening quote — it renders nothing", () => {
    const out = transform('<p><!-- note -->"quoted"</p>');
    expect(out).toBe('<p><!-- note --><span class="pull-double">“</span>quoted”</p>');
  });

  it("a comment does not end a paragraph's first-content state", () => {
    const out = transform("<p><!-- note -->'quoted'</p>");
    expect(out).toBe("<p><!-- note --><span class=\"pull-single\">‘</span>quoted’</p>");
  });

  it("a comment mid-paragraph leaves the surrounding context intact", () => {
    const out = transform('<p>abc<!-- note -->"def</p>');
    expect(out).toBe("<p>abc<!-- note -->”def</p>");
  });

  it("resets context at a block boundary — a new paragraph starts open", () => {
    const out = transform('<p>end of one"</p><p>"start of two</p>');
    expect(out).toBe('<p>end of one”</p><p><span class="pull-double">“</span>start of two</p>');
  });
});

describe("rehypeTypeset — dashes & ellipsis", () => {
  it("converts a double hyphen to an en dash", () => {
    expect(transform("<p>pages 12--14</p>")).toBe("<p>pages 12–14</p>");
  });

  it("converts a triple hyphen to a hair-spaced em dash", () => {
    expect(transform("<p>wait---what</p>")).toBe("<p>wait — what</p>");
  });

  it("hair-spaces an em dash the owner already typed", () => {
    expect(transform("<p>wait—what</p>")).toBe("<p>wait — what</p>");
  });

  it("hair-spaces a spaced em dash without doubling the spaces", () => {
    expect(transform("<p>wait — what</p>")).toBe("<p>wait — what</p>");
  });

  it("converts three literal dots to an ellipsis", () => {
    expect(transform("<p>and then...</p>")).toBe("<p>and then…</p>");
  });

  it("can be disabled via options", () => {
    expect(transform("<p>pages 12--14...</p>", { dashesAndEllipsis: false })).toBe(
      "<p>pages 12--14...</p>",
    );
  });

  it("is idempotent", () => {
    const once = transform("<p>wait---what, and then...</p>");
    const twice = transform(once);
    expect(twice).toBe(once);
  });
});

describe("rehypeTypeset — exclusion contract", () => {
  it("leaves a code-shell figure byte-identical", () => {
    const html =
      '<div class="code-shell"><pre><code>const x = "don\'t";</code></pre></div>';
    expect(transform(html)).toBe(html);
  });

  it("leaves a fiddle figure byte-identical", () => {
    const html = '<figure class="fiddle-figure"><div class="fiddle-split">it\'s here</div></figure>';
    expect(transform(html)).toBe(html);
  });

  it("leaves an mc- (motion-canvas) figure byte-identical", () => {
    const html = '<figure class="mc-figure"><div class="mc-caption">don\'t stop</div></figure>';
    expect(transform(html)).toBe(html);
  });

  it("leaves a terminal block byte-identical", () => {
    const html = '<div class="terminal">it\'s "raw"</div>';
    expect(transform(html)).toBe(html);
  });

  it("leaves a derivation frame's chrome byte-identical", () => {
    // The authored id is a label, not prose: small-caps would wrap it in an
    // inert span, and a cell's fallback quotes raw LaTeX verbatim.
    const html =
      '<figure class="derivation"><div class="derivation__header">' +
      '<span class="derivation__id">LEMMA · 04.03.1</span>' +
      '<span class="derivation__count">3 STEPS</span></div>' +
      '<div class="derivation__rows"><span class="derivation__cell">a\'b "c"</span></div></figure>';
    expect(transform(html)).toBe(html);
  });

  it("leaves an element flagged data-typeset-ignore byte-identical", () => {
    // hast-util-to-html round-trips the bare boolean attribute as
    // data-typeset-ignore="" — the assertion targets that serialized form,
    // not the source markup, since the point is the inner text stayed raw.
    const html = '<div data-typeset-ignore="">it\'s "raw"</div>';
    expect(transform(html)).toBe(html);
  });

  it("leaves inline code inside a transformed paragraph straight-quoted", () => {
    const html = '<p>run <code>it("works")</code> and don\'t forget</p>';
    expect(transform(html)).toBe(
      '<p>run <code>it("works")</code> and don’t forget</p>',
    );
  });

  it("leaves a heading-anchor prefix untouched but transforms the heading text", () => {
    const html =
      '<h2><span class="heading-anchor">##</span><span class="heading-text">don\'t stop</span></h2>';
    expect(transform(html)).toBe(
      '<h2><span class="heading-anchor">##</span><span class="heading-text">don’t stop</span></h2>',
    );
  });
});

describe("rehypeTypeset — hanging punctuation", () => {
  it("wraps a paragraph-initial opening double quote in a pull span", () => {
    const out = transform('<p>"Well," she said.</p>');
    expect(out).toBe('<p><span class="pull-double">“</span>Well,” she said.</p>');
  });

  it("wraps a paragraph-initial opening single quote in a pull span", () => {
    const out = transform("<p>'Well,' she said.</p>");
    expect(out).toBe('<p><span class="pull-single">‘</span>Well,’ she said.</p>');
  });

  it("does not wrap a mid-paragraph quote", () => {
    const out = transform('<p>she said, "Well."</p>');
    expect(out).toContain("“Well.”");
    expect(out).not.toContain("pull-double");
  });

  it("does not wrap a paragraph that doesn't start with a quote", () => {
    const out = transform("<p>Well, she said.</p>");
    expect(out).not.toContain("pull-double");
    expect(out).not.toContain("pull-single");
  });

  it("can be disabled via options", () => {
    const out = transform('<p>"Well," she said.</p>', { hangingPunctuation: false });
    expect(out).not.toContain("pull-double");
  });

  it("is idempotent (no nested pull spans on a second pass)", () => {
    const once = transform('<p>"Well," she said.</p>');
    const twice = transform(once);
    expect(twice).toBe(once);
  });
});

describe("rehypeTypeset — small caps", () => {
  it("wraps a run of 2+ capitals", () => {
    expect(transform("<p>written in HTML and CSS</p>")).toBe(
      '<p>written in <span class="small-caps">HTML</span> and <span class="small-caps">CSS</span></p>',
    );
  });

  it("wraps NASA but leaves a trailing possessive alone", () => {
    expect(transform("<p>NASA's budget</p>")).toBe(
      '<p><span class="small-caps">NASA</span>’s budget</p>',
    );
  });

  it("does not wrap a single capital letter", () => {
    expect(transform("<p>A HTML page</p>")).toBe(
      '<p>A <span class="small-caps">HTML</span> page</p>',
    );
  });

  it("can be disabled via options", () => {
    expect(transform("<p>written in HTML</p>", { smallCaps: false })).toBe(
      "<p>written in HTML</p>",
    );
  });

  it("is idempotent (no nested small-caps spans on a second pass)", () => {
    const once = transform("<p>written in HTML and CSS</p>");
    const twice = transform(once);
    expect(twice).toBe(once);
  });
});

describe("rehypeTypeset — math/symbol substitution", () => {
  it("converts a digit-x-digit pattern to a multiplication sign", () => {
    expect(transform("<p>a 2x4 board</p>")).toBe("<p>a 2×4 board</p>");
  });

  it("preserves the author's spacing around the sign", () => {
    expect(transform("<p>a 2 x 4 board</p>")).toBe("<p>a 2 × 4 board</p>");
  });

  it("leaves a bare-prose hex literal alone (0x1F)", () => {
    expect(transform("<p>mask with 0x1F here</p>")).toBe("<p>mask with 0x1F here</p>");
  });

  it("still converts a multiplication whose left operand ends in 0 (10x2)", () => {
    expect(transform("<p>a 10x2 grid</p>")).toBe("<p>a 10×2 grid</p>");
  });

  it("can be disabled via options", () => {
    expect(transform("<p>a 2x4 board</p>", { mathSymbols: false })).toBe(
      "<p>a 2x4 board</p>",
    );
  });
});

describe("rehypeTypeset — leading elisions", () => {
  it.each([
    ["<p>'tis the season</p>", "<p>’tis the season</p>"],
    ["<p>'Twas brillig</p>", "<p>’Twas brillig</p>"],
    ["<p>tell 'em so</p>", "<p>tell ’em so</p>"],
    ["<p>'cause I said so</p>", "<p>’cause I said so</p>"],
    ["<p>wait 'til later</p>", "<p>wait ’til later</p>"],
    ["<p>walk 'round back</p>", "<p>walk ’round back</p>"],
    ["<p>talk 'bout it</p>", "<p>talk ’bout it</p>"],
  ])("curls %s as an elision, not an opening quote", (input, expected) => {
    expect(transform(input)).toBe(expected);
  });

  it("curls both apostrophes in rock 'n' roll to the right glyph", () => {
    expect(transform("<p>rock 'n' roll</p>")).toBe("<p>rock ’n’ roll</p>");
  });

  it("still opens a genuine single quote in front of an ordinary word", () => {
    expect(transform("<p>he called it 'clever' once</p>")).toBe(
      "<p>he called it ‘clever’ once</p>",
    );
  });

  it("still opens a single quote in front of a word that merely starts like an elision", () => {
    expect(transform("<p>the 'emails' arrived</p>")).toBe("<p>the ‘emails’ arrived</p>");
    expect(transform("<p>a 'nothing' answer</p>")).toBe("<p>a ‘nothing’ answer</p>");
  });
});

describe("rehypeTypeset — foreign content", () => {
  it("never enters an <svg> subtree", () => {
    const svg = '<svg><text>HTML "quoted" -- text</text></svg>';
    expect(transform(`<p>${svg}</p>`)).toBe(`<p>${svg}</p>`);
  });

  it("never enters a <math> subtree", () => {
    const math = '<math><mtext>NASA "quoted" -- text</mtext></math>';
    expect(transform(`<p>${math}</p>`)).toBe(`<p>${math}</p>`);
  });
});

describe("rehypeTypeset — class extraction", () => {
  it("honours an exclusion class inside a whitespace-separated className string", () => {
    const tree = {
      type: "root",
      children: [
        {
          type: "element",
          tagName: "span",
          properties: { className: "foo katex" },
          children: [{ type: "text", value: 'a "quoted" -- run' }],
        },
      ],
    };
    const result = unified().use(rehypeTypeset).runSync(tree as never);
    expect(toHtml(result as Parameters<typeof toHtml>[0])).toBe(
      '<span class="foo katex">a "quoted" -- run</span>',
    );
  });
});

describe("typesetText — prose that never reaches the tree", () => {
  it("applies the same quote, dash, and ellipsis transforms as the tree pass", () => {
    expect(typesetText(`He said "it's fine" -- then... left`)).toBe(
      "He said “it’s fine” – then… left",
    );
  });

  it("leaves small caps and hanging punctuation to the element pass", () => {
    expect(typesetText('"NASA" runs it')).toBe("“NASA” runs it");
  });

  it("opens a quote when the run starts its own context", () => {
    expect(typesetText('"opening')).toBe("“opening");
  });

  it("closes a quote that follows a word in the previous run", () => {
    expect(typesetText('" and on', { prior: "e" })).toBe("” and on");
  });

  it("reads runs sliced from one sentence as that sentence", () => {
    const before = typesetText('She wrote "');
    const link = typesetText("the zine", { prior: before.at(-1) });
    const after = typesetText('" last year', { prior: link.at(-1) });
    expect(`${before}${link}${after}`).toBe("She wrote “the zine” last year");
  });

  it("honours the same switches the plugin takes", () => {
    expect(typesetText('a "b" -- c', { smartQuotes: false })).toBe('a "b" – c');
    expect(typesetText("a -- b", { dashesAndEllipsis: false })).toBe("a -- b");
  });
});
