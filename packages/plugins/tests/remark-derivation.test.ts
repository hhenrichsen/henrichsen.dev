import { describe, it, expect, vi } from "vitest";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkDirective from "remark-directive";
import remarkMath from "remark-math";
import remarkRehype from "remark-rehype";
import rehypeStringify from "rehype-stringify";
import {
  remarkDerivation,
  splitDerivationCells,
  splitDerivationSteps,
  unwrapAlignEnvironment,
} from "../src/remark-derivation";

async function renderHtml(source: string): Promise<string> {
  const processor = unified()
    .use(remarkParse)
    .use(remarkDirective)
    .use(remarkMath)
    .use(remarkDerivation)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeStringify, { allowDangerousHtml: true });
  const file = await processor.process(source);
  return String(file);
}

function derivation(label: string | null, body: string): string {
  const header = label ? `:::derivation[${label}]` : ":::derivation";
  return [header, "$$", "\\begin{align}", body, "\\end{align}", "$$", ":::"].join("\n");
}

describe("unwrapAlignEnvironment", () => {
  it("strips a \\begin{align}...\\end{align} wrapper", () => {
    expect(unwrapAlignEnvironment("\\begin{align}a &= b\\end{align}")).toBe("a &= b");
  });

  it("strips an aligned wrapper too", () => {
    expect(unwrapAlignEnvironment("\\begin{aligned}a &= b\\end{aligned}")).toBe("a &= b");
  });

  it("passes through a source with no align wrapper unchanged", () => {
    expect(unwrapAlignEnvironment("a &= b")).toBe("a &= b");
  });

  it("strips an alignat wrapper along with its column-count argument", () => {
    expect(unwrapAlignEnvironment("\\begin{alignat}{3}a &{}+{}& b &= c\\end{alignat}")).toBe(
      "a &{}+{}& b &= c",
    );
  });

  it("strips the starred alignat and the alignedat variants too", () => {
    expect(unwrapAlignEnvironment("\\begin{alignat*}{2}a &= b\\end{alignat*}")).toBe("a &= b");
    expect(unwrapAlignEnvironment("\\begin{alignedat}{2}a &= b\\end{alignedat}")).toBe("a &= b");
  });
});

describe("splitDerivationSteps", () => {
  it("splits a simple align body on top-level \\\\ separators", () => {
    const steps = splitDerivationSteps("\\begin{align}a &= b \\\\ &= c \\\\ &= d\\end{align}");
    expect(steps).toEqual(["a &= b", "&= c", "&= d"]);
  });

  it("does not split on a \\\\ nested inside a brace group", () => {
    const steps = splitDerivationSteps("\\begin{align}a &= \\text{b \\\\ c}\\end{align}");
    expect(steps).toEqual(["a &= \\text{b \\\\ c}"]);
  });

  it("does not split on a \\\\ nested inside a \\begin...\\end matrix within a step", () => {
    const steps = splitDerivationSteps(
      "\\begin{align}a &= b \\\\ M &= \\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix} \\\\ &= c\\end{align}",
    );
    expect(steps).toEqual([
      "a &= b",
      "M &= \\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}",
      "&= c",
    ]);
  });

  it("handles a single-step body with no row separators at all", () => {
    expect(splitDerivationSteps("\\begin{align}a &= b\\end{align}")).toEqual(["a &= b"]);
  });

  it("consumes a row break's spacing argument instead of leaking it into the next row", () => {
    const steps = splitDerivationSteps("\\begin{align}a &= b \\\\[1ex] &= c\\end{align}");
    expect(steps).toEqual(["a &= b", "&= c"]);
  });

  it("keeps a \\\\[1ex] intact inside a nested environment, where it is not a top-level break", () => {
    const steps = splitDerivationSteps(
      "\\begin{align}f &= \\begin{cases} a & x > 0 \\\\[1ex] b & x \\le 0 \\end{cases}\\end{align}",
    );
    expect(steps).toEqual([
      "f &= \\begin{cases} a & x > 0 \\\\[1ex] b & x \\le 0 \\end{cases}",
    ]);
  });

  it("leaves a bracket that does not follow a row break alone", () => {
    const steps = splitDerivationSteps("\\begin{align}a &= [b] \\\\ c &= [d]\\end{align}");
    expect(steps).toEqual(["a &= [b]", "c &= [d]"]);
  });

  it("ignores escaped braces without treating them as grouping", () => {
    const steps = splitDerivationSteps("\\begin{align}S &= \\{1, 2\\} \\\\ &= T\\end{align}");
    expect(steps).toEqual(["S &= \\{1, 2\\}", "&= T"]);
  });
});

describe("splitDerivationCells", () => {
  it("splits a row at its top-level alignment points", () => {
    expect(splitDerivationCells("a &= b")).toEqual(["a", "= b"]);
  });

  it("keeps the empty leading cell of a continuation row", () => {
    expect(splitDerivationCells("&= c")).toEqual(["", "= c"]);
  });

  it("treats && as an empty cell opening a further alignment pair", () => {
    expect(splitDerivationCells("a &= b && \\text{given}")).toEqual([
      "a",
      "= b",
      "",
      "\\text{given}",
    ]);
  });

  it("does not split on an & inside a brace group", () => {
    expect(splitDerivationCells("a &= \\text{b & c}")).toEqual(["a", "= \\text{b & c}"]);
  });

  it("does not split on a matrix's own column separators", () => {
    expect(
      splitDerivationCells("M &= \\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}"),
    ).toEqual(["M", "= \\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}"]);
  });

  it("treats \\& as a literal ampersand rather than an alignment point", () => {
    expect(splitDerivationCells("a \\& b &= c")).toEqual(["a \\& b", "= c"]);
  });

  it("returns the whole row as one cell when it has no alignment point", () => {
    expect(splitDerivationCells("a = b")).toEqual(["a = b"]);
  });

  it("keeps alignat's empty-group operator cells as cells of their own", () => {
    expect(splitDerivationCells("2x &{}+{}& 3y &{}-{}& z &= 7")).toEqual([
      "2x",
      "{}+{}",
      "3y",
      "{}-{}",
      "z",
      "= 7",
    ]);
  });

  it("does not split on an & inside \\text, even next to row-break-like content", () => {
    expect(splitDerivationCells("a &= b \\\\ c && \\text{x & y \\\\ z}")).toEqual([
      "a",
      "= b \\\\ c",
      "",
      "\\text{x & y \\\\ z}",
    ]);
  });
});

describe("remarkDerivation", () => {
  it("renders a header with id, step count, S1..Sn labels, and emphasizes the last row", async () => {
    const html = await renderHtml(derivation("04.03.1", "a &= b \\\\ &= c"));
    expect(html).toContain('<figure class="derivation" data-derivation-id="04.03.1">');
    expect(html).toContain('<span class="derivation__id">DERIVATION · 04.03.1</span>');
    expect(html).toContain('<span class="derivation__count">2 STEPS</span>');
    expect(html).toContain('<span class="derivation__label">S1</span>');
    expect(html).toContain('<span class="derivation__label">S2</span>');
    expect(html).toMatch(/derivation__row derivation__row--final"[^]*S2/);
    expect(html).not.toContain("katex-display");
  });

  it("lays every row's cells into one shared grid, padding the short rows", async () => {
    const html = await renderHtml(derivation(null, "a &= b && \\text{given} \\\\ &= c"));
    expect(html).toContain('style="--derivation-columns: 4"');
    expect((html.match(/class="derivation__cell/g) ?? []).length).toBe(8);
    expect((html.match(/class="derivation__cell derivation__cell--l"><\/span>/g) ?? []).length).toBe(
      1,
    );
  });

  it("prefixes left-column cells with an empty group so a leading relation keeps its spacing", async () => {
    const bare = await renderHtml(derivation(null, "= b"));
    const aligned = await renderHtml(derivation(null, "&= b"));
    expect(aligned).toContain('<span class="mord"></span><span class="mspace"');
    expect(bare).not.toContain('<span class="mord"></span><span class="mspace"');
  });

  it("omits the id from the header when no label is given", async () => {
    const html = await renderHtml(derivation(null, "a &= b"));
    expect(html).toContain('<span class="derivation__id">DERIVATION</span>');
    expect(html).not.toContain("DERIVATION ·");
  });

  it("carries the authored id as a data attribute for the numbering pass to anchor off", async () => {
    const withId = await renderHtml(derivation("04.03.1", "a &= b"));
    expect(withId).toContain('data-derivation-id="04.03.1"');
    const withoutId = await renderHtml(derivation(null, "a &= b"));
    expect(withoutId).not.toContain("data-derivation-id");
  });

  it("uses singular STEP for a one-step derivation", async () => {
    const html = await renderHtml(derivation(null, "a &= b"));
    expect(html).toContain('<span class="derivation__count">1 STEP</span>');
  });

  it("renders an authored kind and id from directive attributes", async () => {
    const html = await renderHtml(
      [
        ':::derivation{kind="Lemma" id="04.03.2"}',
        "$$",
        "\\begin{align}a &= b\\end{align}",
        "$$",
        ":::",
      ].join("\n"),
    );
    expect(html).toContain('<span class="derivation__id">Lemma · 04.03.2</span>');
  });

  it("takes an authored kind on its own, keeping the shorthand id", async () => {
    const html = await renderHtml(
      [':::derivation[7.1]{kind="Claim"}', "$$", "a &= b", "$$", ":::"].join("\n"),
    );
    expect(html).toContain('<span class="derivation__id">Claim · 7.1</span>');
  });

  it("lets an id attribute win over the [...] shorthand", async () => {
    const html = await renderHtml(
      [':::derivation[shorthand]{id="attribute"}', "$$", "a &= b", "$$", ":::"].join("\n"),
    );
    expect(html).toContain('<span class="derivation__id">DERIVATION · attribute</span>');
  });

  it("renders a per-row \\tag as that row's trailing number, stripped from the KaTeX source", async () => {
    const html = await renderHtml(derivation(null, "a &= b \\\\ a &= c \\tag{1}"));
    expect(html).toContain('<span class="derivation__number">(1)</span>');
    expect((html.match(/derivation__number/g) ?? []).length).toBe(1);
  });

  it("lays an alignat{3} system into six columns, operators included", async () => {
    const html = await renderHtml(
      [
        ":::derivation",
        "$$",
        "\\begin{alignat}{3}",
        "2x &{}+{}& 3y &{}-{}& z &= 7 \\\\",
        "x &{}-{}& y &{}+{}& 4z &= -2",
        "\\end{alignat}",
        "$$",
        ":::",
      ].join("\n"),
    );
    expect(html).toContain('style="--derivation-columns: 6"');
    expect((html.match(/class="derivation__cell/g) ?? []).length).toBe(12);
    expect(html).not.toContain("alignat");
  });

  it("keeps a cases environment, a matrix of matrices and a cfrac tower each whole in one row", async () => {
    const body = [
      "f(x) &= \\begin{cases} \\dfrac{e^{-1/x^2}}{1 + \\tan^2(x)} & \\text{if } x > 0 \\\\[1ex] \\displaystyle\\sum_{n=0}^{\\infty} \\frac{(-1)^n x^{2n}}{(2n)!} & \\text{if } x \\le 0 \\end{cases}",
      "M &= \\begin{pmatrix} \\begin{vmatrix} a & b \\\\ c & d \\end{vmatrix} & 0 \\\\ 0 & \\begin{bmatrix} \\alpha & \\beta \\\\ \\gamma & \\delta \\end{bmatrix} \\end{pmatrix}^{-1}",
      "x &= a_0 + \\cfrac{1}{a_1 + \\cfrac{1}{a_2 + \\cfrac{1}{a_3 + \\cfrac{1}{a_4}}}}",
    ].join(" \\\\ ");

    const steps = splitDerivationSteps(`\\begin{align}${body}\\end{align}`);
    expect(steps).toHaveLength(3);
    expect(splitDerivationCells(steps[0])).toHaveLength(2);
    expect(splitDerivationCells(steps[0])[1]).toContain("\\\\[1ex]");
    expect(splitDerivationCells(steps[1])).toHaveLength(2);
    expect(splitDerivationCells(steps[1])[1]).toContain("\\begin{vmatrix}");
    expect(splitDerivationCells(steps[1])[1]).toContain("\\begin{bmatrix}");

    const html = await renderHtml(derivation(null, body));
    expect(html).toContain('style="--derivation-columns: 2"');
    expect((html.match(/class="derivation__cell/g) ?? []).length).toBe(6);
    expect(html).not.toContain("derivation__cell--error");
  });

  it("carries a \\tag on every row of a multi-row derivation", async () => {
    const html = await renderHtml(
      derivation(null, "a &= b \\tag{M1} \\\\ c &= d \\tag{M2} \\\\ e &= f \\tag{M3}"),
    );
    expect((html.match(/derivation__number/g) ?? []).length).toBe(3);
    for (const tag of ["(M1)", "(M2)", "(M3)"]) {
      expect(html).toContain(`<span class="derivation__number">${tag}</span>`);
    }
  });

  it("renders an unparseable cell as KaTeX's error output without throwing, sparing its siblings", async () => {
    const html = await renderHtml(
      derivation(null, "a &= \\frac{1}{2} \\\\ b &= \\begin{nope} x \\end{nope} \\\\ c &= a + b"),
    );
    expect(html).toContain("derivation__cell--error");
    expect((html.match(/derivation__cell--error/g) ?? []).length).toBe(1);
    expect(html).toContain('class="katex-error"');
    expect(html).toContain("color:var(--red)");
    expect((html.match(/class="derivation__cell/g) ?? []).length).toBe(6);
    expect((html.match(/class="katex"/g) ?? []).length).toBe(5);
  });

  it("marks a cell with an undefined control sequence but still typesets the rest of it", async () => {
    const html = await renderHtml(derivation(null, "a &= \\nonexistentmacro{x} + 1"));
    expect(html).toContain("derivation__cell--error");
    expect(html).not.toContain('class="katex-error"');
    expect(html).toContain("color:var(--red)");
    expect(html).toContain("\\nonexistentmacro");
  });

  it("never throws on any of the gnarly-tex align-family cases", async () => {
    const bodies = [
      // Maxwell, tagged per row.
      "\\nabla \\cdot \\mathbf{E} &= \\frac{\\rho}{\\varepsilon_0} \\tag{M1} \\\\ \\nabla \\cdot \\mathbf{B} &= 0 \\tag{M2}",
      // \underbrace / \overbrace annotations carrying braces, text and `=`.
      "\\mathbb{E}[X] &= \\sum_{k=0}^{n} k \\binom{n}{k} p^k \\\\ &= \\underbrace{np \\sum_{k=1}^{n} \\binom{n-1}{k-1}}_{\\text{index shift } j = k-1} \\\\ &= np \\overbrace{\\left( p + (1-p) \\right)^{n-1}}^{=\\,1}",
      // Nested matrices inside a matrix.
      "M &= \\begin{pmatrix} \\begin{vmatrix} a & b \\\\ c & d \\end{vmatrix} & 0 \\\\ 0 & \\begin{bmatrix} \\alpha & \\beta \\\\ \\gamma & \\delta \\end{bmatrix} \\end{pmatrix}^{-1}",
      // Deep \cfrac nesting.
      "x &= a_0 + \\cfrac{1}{a_1 + \\cfrac{1}{a_2 + \\cfrac{1}{a_3 + \\cfrac{1}{a_4}}}}",
      // \substack, and scripts on an empty group.
      "N &= \\lim_{\\substack{x \\to 0^+ \\\\ y \\to \\infty}} {}^{14}_{7}\\mathrm{N}",
      // Unicode in \text, accents, explicit color.
      "\\hat{\\theta}_{\\text{MLE}} &\\ne \\tilde{\\theta} \\text{ when } \\textcolor{red}{\\sigma^2 \\to \\infty}",
    ];
    for (const body of bodies) {
      const html = await renderHtml(derivation(null, body));
      expect(html).toContain('class="derivation"');
      expect(html).not.toContain("derivation__cell--error");
    }
  });

  it("leaves an unrelated directive name untouched", async () => {
    const html = await renderHtml([":::note", "unrelated body prose", ":::"].join("\n"));
    expect(html).not.toContain("derivation");
  });

  it("leaves a derivation with no math child untouched", async () => {
    const html = await renderHtml([":::derivation", "just prose, no math", ":::"].join("\n"));
    expect(html).not.toContain('class="derivation"');
  });
});

describe("remarkDerivation — body contract", () => {
  const MATH = ["$$", "\begin{align}", "a &= b \\\\", "c &= d", "\end{align}", "$$"].join("\n");

  it("renders the frame when the body is exactly one math block", async () => {
    const html = await renderHtml([":::derivation", MATH, ":::"].join("\n"));
    expect(html).toContain('<figure class="derivation">');
  });

  it("renders the frame when a label precedes the lone math block", async () => {
    const html = await renderHtml([":::derivation[04.03.1]", MATH, ":::"].join("\n"));
    expect(html).toContain('data-derivation-id="04.03.1"');
  });

  it("keeps prose authored beside the math instead of dropping it", async () => {
    const html = await renderHtml(
      [":::derivation", "A sentence about the algebra.", "", MATH, ":::"].join("\n"),
    );
    expect(html).toContain("A sentence about the algebra.");
    expect(html).not.toContain('<figure class="derivation"');
  });

  it("keeps prose authored after the math too", async () => {
    const html = await renderHtml(
      [":::derivation", MATH, "", "A closing note.", ":::"].join("\n"),
    );
    expect(html).toContain("A closing note.");
    expect(html).not.toContain('<figure class="derivation"');
  });

  it("warns at build time when the body isn't a lone math block", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await renderHtml([":::derivation", "Just prose.", ":::"].join("\n"));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("[remark-derivation]"));
    warn.mockRestore();
  });

  it("doesn't warn on a well-formed derivation", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await renderHtml([":::derivation", MATH, ":::"].join("\n"));
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
