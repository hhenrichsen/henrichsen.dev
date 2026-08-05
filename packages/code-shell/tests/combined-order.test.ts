import { describe, it, expect } from "vitest";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkMdx from "remark-mdx";
import remarkDirective from "remark-directive";
import remarkRehype from "remark-rehype";
import rehypeStringify from "rehype-stringify";
import { remarkStepwise } from "../src/stepwise";
import { remarkResult } from "../src/result";
import { remarkTerminal } from "../src/terminal";
import { remarkCodeShell } from "../src/plugin";

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

// Simulates the eventual site plugin order: remark-directive claims container
// directive syntax first, then stepwise and result claim their directives,
// then terminal claims its reserved-lang fences, and code-shell renders
// whatever fences are left — motion-canvas/fiddle extraction sits between
// terminal and code-shell on the real site but has no fixture content here.
const DOC = [
  ':::stepwise{title="trace it"}',
  "```ts",
  "const state = { x: 1 };",
  "```",
  "```ts {1}",
  "const x = 1;",
  "```",
  ":::",
  "",
  ':::result{exit=1}',
  "```rust",
  'fn main() { panic!(); }',
  "```",
  "```output",
  "panicked",
  "```",
  ":::",
  "",
  "```terminal",
  "$ ls",
  "README.md",
  "```",
  "",
  "```ts",
  "const y = 2;",
  "```",
].join("\n");

async function render(mdx: boolean): Promise<string> {
  const path = join(fixturesDir, mdx ? "post.mdx" : "post.md");
  const file = mdx
    ? await unified()
        .use(remarkParse)
        .use(remarkMdx)
        .use(remarkDirective)
        .use(remarkStepwise)
        .use(remarkResult)
        .use(remarkTerminal)
        .use(remarkCodeShell)
        .use(remarkRehype, { allowDangerousHtml: true })
        .use(rehypeStringify, { allowDangerousHtml: true })
        .process({ path, cwd: fixturesDir, value: DOC })
    : await unified()
        .use(remarkParse)
        .use(remarkDirective)
        .use(remarkStepwise)
        .use(remarkResult)
        .use(remarkTerminal)
        .use(remarkCodeShell)
        .use(remarkRehype, { allowDangerousHtml: true })
        .use(rehypeStringify, { allowDangerousHtml: true })
        .process({ path, cwd: fixturesDir, value: DOC });
  return String(file);
}

describe("combined plugin order: directive -> stepwise -> result -> terminal -> code-shell", () => {
  it.each([
    ["md", false],
    ["mdx", true],
  ] as const)("each renderer owns its block, none double-render (.%s)", async (_label, mdx) => {
    const html = await render(mdx);

    expect(html).toContain('<figure class="stepwise">');
    expect(html).toContain('<figure class="code-result">');
    expect(html).toContain('<figure class="terminal">');
    expect((html.match(/<figure class="code-shell"/g) ?? []).length).toBe(2);

    // The result directive's own program fence is left for code-shell to render
    // in place; the standalone trailing fence is the other one. Neither the
    // stepwise panes nor the terminal fence get a second, code-shell render.
    expect(html).toContain('<figure class="code-shell" data-lang="rust"');
    expect(html).not.toContain('<figure class="code-shell" data-lang="terminal"');
    expect((html.match(/terminal__code/g) ?? []).length).toBe(1);
  });

  it("produces identical output between .md and .mdx", async () => {
    const md = await render(false);
    const mdx = await render(true);
    expect(mdx).toEqual(md);
  });
});
