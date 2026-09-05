import { describe, it, expect } from "vitest";
import { unified } from "unified";
import { fromHtml } from "hast-util-from-html";
import { toHtml } from "hast-util-to-html";
import { rehypeNumberedBlocks, slugifyDerivationId } from "../src/rehype-numbered-blocks";
import { SITE_FIGURE_KINDS } from "./helpers";

// Same routing as rehype-typeset.test.ts: through a real unified() processor
// (the only way to invoke a unified Plugin without fighting its
// `this: Processor` typing), with the tree crossing the hast-util-*
// boundaries as unknown because each nests its own @types/hast copy.
function transform(html: string): string {
  const tree = fromHtml(html, { fragment: true });
  const result = unified()
    .use(rehypeNumberedBlocks, { kinds: SITE_FIGURE_KINDS })
    .runSync(tree as never);
  return toHtml(result as Parameters<typeof toHtml>[0]);
}

const codeShell = (title: string) =>
  `<figure class="code-shell"><header class="code-shell__bar">` +
  `<span class="code-shell__tag">TypeScript</span>` +
  `<span class="code-shell__title">${title}</span>` +
  `</header><pre class="code-shell__body"><code>x</code></pre></figure>`;

const terminal = () =>
  `<figure class="terminal"><header class="terminal__bar">` +
  `<span class="terminal__tag">SHELL</span></header>` +
  `<pre class="terminal__body"><code>x</code></pre></figure>`;

const tableWrap = () => `<div class="table-wrap"><table><tbody><tr><td>a</td></tr></tbody></table></div>`;

const proseFigure = () =>
  `<figure class="prose-figure"><img src="/a.png" alt=""><figcaption class="prose-figure__caption">` +
  `<span class="prose-figure__number">FIG 01</span>` +
  `<span class="prose-figure__caption-text">A caption</span></figcaption></figure>`;

const mcStaticFigure = () =>
  `<figure class="mc-static-figure"><div class="mc-frame"><div class="mc-body">` +
  `<div class="mc-canvas-box"><div class="mc-canvas-media">` +
  `<img class="mc-still mc-still--dark" src="/posters/a.webp" alt="">` +
  `<img class="mc-still mc-still--light" src="/posters/b.webp" alt="">` +
  `</div></div></div></div><figcaption class="mc-caption">A still</figcaption></figure>`;

const derivation = (id?: string) =>
  `<figure class="derivation"${id ? ` data-derivation-id="${id}"` : ""}>` +
  `<div class="derivation__header"><span class="derivation__id">DERIVATION${id ? ` · ${id}` : ""}</span>` +
  `<span class="derivation__count">1 STEP</span></div></figure>`;

const stepwise = () =>
  `<figure class="stepwise"><header class="stepwise__bar">` +
  `<span class="stepwise__title">push — step 1</span></header>` +
  `<pre class="stepwise__pane stepwise__state"><code>x</code></pre>` +
  `<pre class="stepwise__pane stepwise__src"><code>y</code></pre></figure>`;

const mathDisplay = () => `<span class="katex-display"><span class="katex">x</span></span>`;

// The caption line every kind gets: number, optional caption, hairline.
const line = (id: string, text: string, caption = "") =>
  `<div class="figure-number-line"><a class="figure-number frame-number" href="#${id}" data-pagefind-ignore>${text}</a>` +
  caption +
  `<span class="figure-number-line__rule" aria-hidden="true"></span></div>`;

describe("rehypeNumberedBlocks — kind detection and per-kind ordinals", () => {
  it("wraps a code frame and hangs the caption line below the plate", () => {
    const html = transform(codeShell("a.ts"));
    expect(html).toContain('<figure class="figure-block figure-block--code" id="code-01">');
    expect(html).toContain('<figure class="code-shell"><header class="code-shell__bar">');
    expect(html).toContain(`</figure>${line("code-01", "CODE 01")}</figure>`);
  });

  it("numbers a stepwise pair as one STEP unit", () => {
    const html = transform(stepwise() + stepwise());
    expect(html).toContain('<figure class="figure-block figure-block--step" id="step-01">');
    expect(html).toContain(`</figure>${line("step-02", "STEP 02")}</figure>`);
    expect(html).not.toContain("CODE 01");
  });

  it("numbers a display math block as EQ, with no caption to carry", () => {
    const html = transform(mathDisplay());
    expect(html).toContain('<figure class="figure-block figure-block--eq" id="eq-01">');
    expect(html).toContain(`</span>${line("eq-01", "EQ 01")}</figure>`);
  });

  it("numbers a failed display block, so the fallback still gets an identifier", () => {
    const html = transform(`<span class="katex-error">\\begin{multline}</span>`);
    expect(html).toContain('id="eq-01"');
    expect(html).toContain("EQ 01");
  });

  it("leaves an inline math failure inside prose unnumbered", () => {
    const html = transform(`<p>text <span class="katex-error">\\nope</span> more</p>`);
    expect(html).not.toContain("figure-number");
    expect(html).not.toContain('id="eq-01"');
  });

  it("numbers a terminal with its own TERM label, not the code counter", () => {
    const html = transform(codeShell("a.ts") + terminal());
    expect(html).toContain('id="code-01"');
    expect(html).toContain('href="#term-01" data-pagefind-ignore>TERM 01</a>');
  });

  it("increments each kind's counter independently in document order", () => {
    const html = transform(codeShell("a.ts") + terminal() + codeShell("b.ts") + terminal());
    expect(html.match(/CODE \d\d/g)).toEqual(["CODE 01", "CODE 02"]);
    expect(html.match(/TERM \d\d/g)).toEqual(["TERM 01", "TERM 02"]);
  });

  it("zero-pads the ordinal in both the chip and the id", () => {
    const html = transform(terminal().repeat(2));
    expect(html).toContain('id="term-02"');
    expect(html).toContain("TERM 02");
  });

  it("promotes an image figure's existing caption into the shared line anatomy", () => {
    const html = transform(proseFigure());
    expect(html).toContain('<figure class="prose-figure" id="fig-01">');
    expect(html).toContain('<figcaption class="prose-figure__caption figure-number-line">');
    expect(html).toContain(
      '<a class="prose-figure__number figure-number frame-number" href="#fig-01">FIG 01</a>',
    );
    expect(html).toContain('<span class="figure-number-line__rule" aria-hidden="true"></span>');
    expect(html.match(/class="figure-number-line"/g)).toBeNull();
  });

  it("numbers a static scene as a picture and shares the FIG run with image figures", () => {
    const html = transform(proseFigure() + mcStaticFigure() + proseFigure());
    expect(html).toContain('<figure class="mc-static-figure" id="fig-02">');
    expect(html).toContain(
      `<span class="mc-caption figure-number-line__caption">A still</span>`,
    );
    expect(html).toContain(line("fig-02", "FIG 02", '<span class="mc-caption figure-number-line__caption">A still</span>'));
    const numbers = [...html.matchAll(/href="#(fig-\d+)"/g)].map((m) => m[1]);
    expect(numbers).toEqual(["fig-01", "fig-02", "fig-03"]);
    expect(html).toContain(">FIG 03<");
  });

  it("wraps a table with the caption line below the scroll region", () => {
    const html = transform(tableWrap());
    expect(html).toContain('<figure class="figure-block figure-block--table" id="table-01">');
    expect(html).toContain('<div class="table-wrap"><table>');
    expect(html).toContain(`</div>${line("table-01", "TABLE 01")}</figure>`);
  });
});

describe("rehypeNumberedBlocks — captions", () => {
  it("moves an animation's figcaption onto its caption line, retagged to fit inside it", () => {
    const html = transform(
      `<figure class="mc-figure"><div class="mc-frame"></div>` +
        `<figcaption class="mc-caption">Example presentation</figcaption></figure>`,
    );
    expect(html).toContain('<figure class="mc-figure" id="anim-01">');
    expect(html).toContain(
      `<span class="mc-caption figure-number-line__caption">Example presentation</span>`,
    );
    expect(html).not.toContain("<figcaption");
    expect(html.indexOf("figure-number-line")).toBeLessThan(html.indexOf("mc-caption"));
  });

  it("numbers a diagram as DIA and absorbs its caption", () => {
    const html = transform(
      `<figure class="prose-diagram"><div class="prose-diagram__canvas"><svg></svg></div>` +
        `<figcaption class="prose-diagram__caption">How it flows</figcaption></figure>`,
    );
    expect(html).toContain('<figure class="prose-diagram" id="dia-01">');
    expect(html).toContain(
      `<span class="prose-diagram__caption figure-number-line__caption">How it flows</span>`,
    );
    expect(html).toContain('href="#dia-01"');
    expect(html).not.toContain("<figcaption");
  });

  it("renders a captionless kind as just the number and the rule", () => {
    const html = transform(`<figure class="fiddle-figure"><div class="fiddle-frame"></div></figure>`);
    expect(html).toContain(line("fiddle-01", "FIDDLE 01"));
  });
});

describe("rehypeNumberedBlocks — nesting", () => {
  it("does not give a fiddle's inner code pane a CODE number of its own", () => {
    const html = transform(
      `<figure class="fiddle-figure"><div class="fiddle-frame">` +
        `<header class="code-shell__bar fiddle-frame__bar"><span class="code-shell__tag">TSX</span></header>` +
        `<div class="fiddle-pane fiddle-pane-code">${codeShell("fiddle.tsx")}</div>` +
        `</div></figure>`,
    );
    expect(html).toContain('class="fiddle-figure" id="fiddle-01"');
    expect(html).toContain("FIDDLE 01");
    expect(html).not.toContain("CODE 01");
    expect(html).not.toContain('id="code-01"');
  });

  it("numbers a code/result split as one CODE unit, not its inner code pane", () => {
    const html = transform(
      `<figure class="code-result">${codeShell("main.rs")}<div class="code-result__output"></div></figure>`,
    );
    expect(html).toContain('<figure class="figure-block figure-block--code" id="code-01">');
    expect(html).toContain(`</figure>${line("code-01", "CODE 01")}</figure>`);
    expect(html.match(/figure-number-line/g)).toHaveLength(2);
  });
});

describe("rehypeNumberedBlocks — excluded contexts", () => {
  it("skips furniture inside a margin note (its body is cloned, so ids would collide)", () => {
    const html = transform(
      `<aside class="footnote-note">${codeShell("a.ts")}</aside>` +
        `<div class="footnotes"><div class="footnote">${codeShell("a.ts")}</div></div>`,
    );
    expect(html).not.toContain("figure-number");
    expect(html).not.toContain('id="code-01"');
  });

  it("keeps the main column's counter unaffected by a skipped note", () => {
    const html = transform(
      `<aside class="footnote-note">${terminal()}</aside>` + terminal(),
    );
    expect(html.match(/TERM \d\d/g)).toEqual(["TERM 01"]);
  });
});

describe("rehypeNumberedBlocks — derivations", () => {
  it("anchors off the authored id rather than taking a second number", () => {
    const html = transform(derivation("04.03.1"));
    expect(html).toContain('id="derivation-04-03-1"');
    expect(html).toContain(
      '<a class="derivation__id figure-number" href="#derivation-04-03-1">',
    );
    expect(html).not.toContain("DERIVATION 01<");
  });

  it("falls back to a document-order ordinal when unnamed", () => {
    const html = transform(derivation() + derivation());
    expect(html).toContain('id="derivation-01"');
    expect(html).toContain('id="derivation-02"');
  });

  it("does not consume a figure ordinal", () => {
    const html = transform(derivation("a.1") + proseFigure());
    expect(html).toContain('id="fig-01"');
  });

  it("slugifies an authored id into a selectable token", () => {
    expect(slugifyDerivationId("04.03.1")).toBe("04-03-1");
    expect(slugifyDerivationId("Lemma A")).toBe("lemma-a");
    expect(slugifyDerivationId("--x--")).toBe("x");
  });
});

describe("rehypeNumberedBlocks — id stability", () => {
  it("produces identical output across repeated runs on identical input", () => {
    const source = codeShell("a.ts") + tableWrap() + proseFigure() + terminal();
    expect(transform(source)).toBe(transform(source));
  });

  it("numbers by document order, not by kind grouping", () => {
    const html = transform(terminal() + codeShell("a.ts") + terminal());
    const order = html.match(/(TERM|CODE) \d\d/g);
    expect(order).toEqual(["TERM 01", "CODE 01", "TERM 02"]);
  });
});

describe("rehypeNumberedBlocks — derivation id edge cases", () => {
  it("falls back to the ordinal when an authored id slugs to nothing", () => {
    const html = transform(derivation("Δ"));
    expect(html).toContain('id="derivation-01"');
    expect(html).not.toContain('id="derivation-"');
    expect(html).toContain('href="#derivation-01"');
  });

  it("de-dupes two authored ids that slug the same", () => {
    const html = transform(derivation("a.1") + derivation("a-1"));
    expect(html).toContain('id="derivation-a-1"');
    expect(html).toContain('id="derivation-a-1-2"');
    expect(html).toContain('href="#derivation-a-1-2"');
  });

  it("de-dupes two non-ASCII ids that both slug to nothing", () => {
    const html = transform(derivation("Δ") + derivation("Ω"));
    expect(html).toContain('id="derivation-01"');
    expect(html).toContain('id="derivation-02"');
  });
});

describe("rehypeNumberedBlocks — MDX node shapes", () => {
  // mc/fiddle frames reach this pass as mdxJsxFlowElement nodes, which carry
  // `name`/`attributes` where hast elements carry `tagName`/`properties`.
  function mdxTransform(tree: unknown): unknown {
    return unified()
      .use(rehypeNumberedBlocks, { kinds: SITE_FIGURE_KINDS })
      .runSync(tree as never);
  }

  const mdxElement = (name: string, className: string, children: unknown[]) => ({
    type: "mdxJsxFlowElement",
    name,
    attributes: [{ type: "mdxJsxAttribute", name: "class", value: className }],
    children,
  });

  it("promotes an MDX-shaped prose-figure number to an anchor, not a span", () => {
    const tree = {
      type: "root",
      children: [
        mdxElement("figure", "prose-figure", [
          mdxElement("figcaption", "prose-figure__caption", [
            mdxElement("span", "prose-figure__number", [{ type: "text", value: "FIG 01" }]),
          ]),
        ]),
      ],
    };
    const result = mdxTransform(tree) as {
      children: [{ children: [{ children: [{ name: string; attributes: unknown[] }] }] }];
    };
    const number = result.children[0].children[0].children[0];
    expect(number.name).toBe("a");
    expect(number.attributes).toContainEqual({
      type: "mdxJsxAttribute",
      name: "href",
      value: "#fig-01",
    });
  });

  it("promotes an MDX-shaped derivation header to an anchor", () => {
    const tree = {
      type: "root",
      children: [
        mdxElement("figure", "derivation", [
          mdxElement("div", "derivation__header", [
            mdxElement("span", "derivation__id", [{ type: "text", value: "DERIVATION" }]),
          ]),
        ]),
      ],
    };
    const result = mdxTransform(tree) as {
      children: [{ children: [{ children: [{ name: string }] }] }];
    };
    expect(result.children[0].children[0].children[0].name).toBe("a");
  });

  it("retags an MDX-shaped mc caption into the shared caption line", () => {
    const tree = {
      type: "root",
      children: [
        mdxElement("figure", "mc-figure", [
          mdxElement("figcaption", "mc-caption", [{ type: "text", value: "A scene" }]),
        ]),
      ],
    };
    const result = mdxTransform(tree) as { children: [{ children: [{ name?: string }] }] };
    const line = result.children[0].children[0];
    expect(line).toMatchObject({ type: "element", tagName: "div" });
    const caption = (line as unknown as { children: [unknown, { name: string }] }).children[1];
    expect(caption.name).toBe("span");
  });
});

// remark-margin-footnotes leaves a block-hosted marker in a carrier span
// directly after its block; the caption line it rides is minted here.
const carrier = (n: number) =>
  `<span class="footnote-host-marker" data-footnote-host="${n}">` +
  `<sup class="footnote-marker"><a class="footnote-marker__link" id="footnote-ref-${n}" ` +
  `href="#footnote-${n}" data-footnote="${n}">${n}</a></sup></span>`;

const hostedMarker = (n: number) =>
  `<sup class="footnote-marker"><a class="footnote-marker__link" id="footnote-ref-${n}" ` +
  `href="#footnote-${n}" data-footnote="${n}">${n}</a></sup>`;

describe("rehypeNumberedBlocks — hosted footnote markers", () => {
  it("puts an equation's marker in its caption line, beside the chip", () => {
    const html = transform(`${mathDisplay()}${carrier(1)}`);
    expect(html).toContain(`>EQ 01</a>${hostedMarker(1)}<span class="figure-number-line__rule"`);
    expect(html).not.toContain("footnote-host-marker");
  });

  it("puts a figure's marker after its number, ahead of the authored caption", () => {
    const html = transform(`${proseFigure()}${carrier(2)}`);
    expect(html).toContain(
      `>FIG 01</a>${hostedMarker(2)}<span class="prose-figure__caption-text">`,
    );
  });

  it("puts a table's marker in the caption line the wrapper gains", () => {
    const html = transform(`${tableWrap()}${carrier(3)}`);
    expect(html).toContain(`>TABLE 01</a>${hostedMarker(3)}`);
  });

  it("carries every marker a block hosts, in order", () => {
    const html = transform(`${mathDisplay()}${carrier(1)}${carrier(2)}`);
    expect(html).toContain(`>EQ 01</a>${hostedMarker(1)}${hostedMarker(2)}`);
  });

  it("reads past the newlines between block siblings", () => {
    const html = transform(`${mathDisplay()}\n${carrier(1)}\n`);
    expect(html).toContain(`>EQ 01</a>${hostedMarker(1)}`);
  });

  it("leaves the marker standing when the block ahead never gets numbered", () => {
    const html = transform(`<p>Prose.</p>${carrier(4)}`);
    expect(html).not.toContain("footnote-host-marker");
    expect(html).toContain(hostedMarker(4));
  });
});
