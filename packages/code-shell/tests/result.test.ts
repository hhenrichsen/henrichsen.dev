import { describe, it, expect } from "vitest";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkDirective from "remark-directive";
import remarkRehype from "remark-rehype";
import rehypeStringify from "rehype-stringify";
import type { Root, Code } from "mdast";
import { visit } from "unist-util-visit";
import { remarkResult } from "../src/result";
import { remarkCodeShell } from "../src/plugin";

async function renderHtml(source: string, withCodeShell = true): Promise<string> {
  const processor = unified()
    .use(remarkParse)
    .use(remarkDirective)
    .use(remarkResult)
    .use(withCodeShell ? remarkCodeShell : () => (tree: Root) => tree)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeStringify, { allowDangerousHtml: true });
  const file = await processor.process(source);
  return String(file);
}

const RESULT = [
  ':::result{exit=101}',
  "```rust",
  'fn main() { panic!("boom"); }',
  "```",
  "```output",
  "thread panicked at boom",
  "```",
  ":::",
].join("\n");

describe("remarkResult", () => {
  it("wraps the directive as a figure.code-result", async () => {
    const html = await renderHtml(RESULT);
    expect(html).toContain('<figure class="code-result">');
  });

  it("shows RESULT and EXIT chrome when exit is present", async () => {
    const html = await renderHtml(RESULT);
    expect(html).toContain("RESULT");
    expect(html).toContain("EXIT 101");
  });

  it("marks a non-zero exit with data-failed", async () => {
    const html = await renderHtml(RESULT);
    expect(html).toContain('data-failed="true"');
  });

  it("omits the exit segment and data-failed when exit is absent", async () => {
    const source = [
      ':::result',
      "```rust",
      "fn main() {}",
      "```",
      "```output",
      "ok",
      "```",
      ":::",
    ].join("\n");
    const html = await renderHtml(source);
    expect(html).not.toContain("EXIT");
    expect(html).not.toContain("data-failed");
  });

  it("does not mark a zero exit as failed", async () => {
    const source = [
      ':::result{exit=0}',
      "```rust",
      "fn main() {}",
      "```",
      "```output",
      "ok",
      "```",
      ":::",
    ].join("\n");
    const html = await renderHtml(source);
    expect(html).toContain("EXIT 0");
    expect(html).not.toContain("data-failed");
  });

  it("leaves the code fence as a code node for code-shell to render", async () => {
    const processor = unified().use(remarkParse).use(remarkDirective).use(remarkResult);
    const tree = processor.parse(RESULT) as Root;
    const transformed = (await processor.run(tree)) as Root;
    const codes: Code[] = [];
    visit(transformed, "code", (node: Code) => codes.push(node));
    expect(codes).toHaveLength(1);
    expect(codes[0].lang).toBe("rust");
  });

  it("renders the code fence through code-shell as a code-shell figure inside the wrapper", async () => {
    const html = await renderHtml(RESULT);
    expect(html).toContain('<figure class="code-shell"');
    expect(html.indexOf('<figure class="code-result">')).toBeLessThan(
      html.indexOf('<figure class="code-shell"'),
    );
  });

  it("renders the output pane with escaped content", async () => {
    const source = [
      ':::result{exit=1}',
      "```rust",
      "fn main() {}",
      "```",
      "```output",
      "<script>alert(1)</script>",
      "```",
      ":::",
    ].join("\n");
    const html = await renderHtml(source);
    expect(html).toContain("code-result__output");
    expect(html).not.toContain("<script>alert(1)</script>");
  });

  it("tolerates a missing output fence, rendering just the wrapper", async () => {
    const source = [
      ':::result{exit=1}',
      "```rust",
      "fn main() {}",
      "```",
      ":::",
    ].join("\n");
    const html = await renderHtml(source);
    expect(html).toContain('<figure class="code-result">');
    expect(html).not.toContain("code-result__output");
  });
});

describe("result output selection and exit validation", () => {
  it("selects the output pane by lang, leaving other fences for code-shell", async () => {
    const source = [
      ":::result{exit=0}",
      "```rust",
      "fn main() {}",
      "```",
      "```toml",
      'name = "demo"',
      "```",
      "```output",
      "ok",
      "```",
      ":::",
    ].join("\n");
    const html = await renderHtml(source);
    expect(html).toContain("code-result__output");
    expect((html.match(/code-shell/g) ?? []).length).toBeGreaterThan(1);
    expect(html).toContain("ok");
    expect(html).not.toContain('data-failed');
  });

  it("renders a lone output fence as the output pane with no source", async () => {
    const source = [":::result", "```output", "just output", "```", ":::"].join("\n");
    const html = await renderHtml(source);
    expect(html).toContain("code-result__output");
    expect(html).not.toContain("code-shell__body");
  });

  it("treats exit=00 as success and drops chrome for a non-numeric exit", async () => {
    const zero = [":::result{exit=00}", "```output", "ok", "```", ":::"].join("\n");
    const zeroHtml = await renderHtml(zero);
    expect(zeroHtml).not.toContain("data-failed");
    expect(zeroHtml).toContain("EXIT 0<");

    const bad = [':::result{exit="wat"}', "```output", "ok", "```", ":::"].join("\n");
    const badHtml = await renderHtml(bad);
    expect(badHtml).not.toContain("code-result__exit");
    expect(badHtml).not.toContain("data-failed");
  });
});
