import { describe, expect, it } from "vitest";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkStringify from "remark-stringify";
import remarkDirective from "remark-directive";
import remarkMath from "remark-math";
import remarkRehype from "remark-rehype";
import rehypeStringify from "rehype-stringify";
import type { VFile } from "vfile";
import { remarkMathFlag } from "../src/util/RemarkMathFlag";
import { remarkDerivation } from "@henrichsen.dev/plugins/remark-prose";

interface AstroFileData {
  astro?: {
    frontmatter?: Record<string, unknown>;
  };
}

function process(markdown: string): VFile {
  return unified()
    .use(remarkParse)
    .use(remarkMath)
    .use(remarkMathFlag)
    .use(remarkStringify)
    .processSync(markdown);
}

function hasMath(file: VFile): boolean {
  const data = file.data as AstroFileData;
  return data.astro?.frontmatter?.hasMath === true;
}

describe("remarkMathFlag", () => {
  it("flags a page with inline math", () => {
    expect(hasMath(process("some prose with $x^2$ inline"))).toBe(true);
  });

  it("flags a page with display math", () => {
    expect(hasMath(process("$$\nx^2 + y^2 = z^2\n$$"))).toBe(true);
  });

  it("does not flag a page with no math at all", () => {
    expect(hasMath(process("just plain prose, nothing to see here"))).toBe(false);
  });

  it("does not flag a `$`-lookalike sitting inside a code span", () => {
    expect(hasMath(process("prose with a literal `$x$` code span"))).toBe(false);
  });

  it("does not flag a `$`-lookalike sitting inside a code fence", () => {
    expect(hasMath(process("```\nconst price = `$x$`;\n```"))).toBe(false);
  });
});

describe("remarkMathFlag + remarkDerivation ordering", () => {
  // remarkDerivation consumes/restructures the `math` node it renders,
  // replacing it with a raw `{type: "html"}` node — so if remarkMathFlag
  // ran AFTER remarkDerivation, a derivation-only page (no other math on
  // the page) would visit a tree with no `math`/`inlineMath` node left to
  // find, and hasMath would wrongly stay false. astro.config.mjs places
  // remarkMathFlag directly after remarkMath and BEFORE remarkDerivation
  // for exactly this reason — this test pins that ordering by running the
  // real pipeline shape, not just each plugin in isolation.
  function processDerivation(markdown: string): VFile {
    return unified()
      .use(remarkParse)
      .use(remarkDirective)
      .use(remarkMath)
      .use(remarkMathFlag)
      .use(remarkDerivation)
      .use(remarkRehype, { allowDangerousHtml: true })
      .use(rehypeStringify, { allowDangerousHtml: true })
      .processSync(markdown);
  }

  const DERIVATION = [
    ":::derivation",
    "$$",
    "\\begin{align}",
    "a &= b",
    "\\end{align}",
    "$$",
    ":::",
  ].join("\n");

  it("still flags hasMath on a derivation-only page", () => {
    expect(hasMath(processDerivation(DERIVATION))).toBe(true);
  });

  it("the derivation frame itself still rendered (the math node was consumed)", () => {
    const file = processDerivation(DERIVATION);
    expect(String(file)).toContain('class="derivation"');
  });
});
