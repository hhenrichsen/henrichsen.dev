import { describe, it, expect } from "vitest";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkMdx from "remark-mdx";
import type { Root, Html, Code } from "mdast";
import { visit } from "unist-util-visit";
import { remarkCodeShell } from "../src/plugin";

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

async function render(source: string, path = join(fixturesDir, "post.md")): Promise<string> {
  const processor = unified().use(remarkParse).use(remarkCodeShell);
  const tree = processor.parse({ path, cwd: fixturesDir, value: source }) as Root;
  const transformed = (await processor.run(tree, { path, cwd: fixturesDir, value: source })) as Root;
  const htmlNodes: string[] = [];
  visit(transformed, "html", (node: Html) => htmlNodes.push(node.value));
  expect(htmlNodes.length).toBe(1);
  return htmlNodes[0];
}

describe("remarkCodeShell pipeline (.md)", () => {
  it("renders a plain code block as a code-shell figure", async () => {
    const html = await render('```ts\nconst x = 1;\n```');
    expect(html).toContain('<figure class="code-shell"');
    expect(html).toContain('<span class="code-shell__tag">TypeScript</span>');
    expect(html).toContain('code-shell__copy');
    expect(html).toContain("const");
  });

  it("escapes gnarly content: braces, angle brackets, quotes, backticks, arrows", async () => {
    const source = [
      '```ts',
      'const obj = { a: 1 };',
      'const fn = (x: number) => x < 1 && x > -1;',
      'const s = "a \'quote\' and a `backtick`";',
      '```',
    ].join('\n');
    const html = await render(source);
    // Shiki (hast-util-to-html) encodes `<`/`&` as numeric character references,
    // so the raw operator text never appears unescaped in the output.
    expect(html).not.toContain('x < 1 && x > -1;<');
    expect(html).toContain('&#x3C;');
    expect(html).toContain('&#x26;');
    // Braces/quotes/backticks are safe as literal text content and pass through
    // (Shiki splits tokens across spans, so check the raw characters survive).
    expect(html).toContain(' {</span>');
    expect(html).toContain(' };</span>');
    expect(html).toContain("a 'quote' and a `backtick`");
  });

  it("renders a diff block with ins/del markers from before=/after=", async () => {
    const source = '```ts before="diff-before.ts" after="diff-after.ts"\n```';
    const html = await render(source);
    expect(html).toContain('data-ins="true"');
    expect(html).toContain('data-del="true"');
    expect(html).toContain('code-shell__title');
    expect(html).toContain('diff-after.ts');
  });

  it("renders a collapsed block behind an expand toggle", async () => {
    const source = '```ts collapsed\nconst x = 1;\nconst y = 2;\n```';
    const html = await render(source);
    expect(html).toContain('data-collapsible="true"');
    expect(html).toContain('code-shell__expand');
    expect(html).toContain('code-shell__foldinner');
  });

  it("passes a motion-canvas fence through untouched", async () => {
    const source = '```tsx motion-canvas\nexport default makeScene2D(function* () {});\n```';
    const processor = unified().use(remarkParse).use(remarkCodeShell);
    const path = join(fixturesDir, "post.md");
    const tree = processor.parse({ path, cwd: fixturesDir, value: source }) as Root;
    const transformed = (await processor.run(tree, { path, cwd: fixturesDir, value: source })) as Root;
    let sawHtml = false;
    let sawCode = false;
    visit(transformed, (node) => {
      if (node.type === "html") sawHtml = true;
      if (node.type === "code") sawCode = true;
    });
    expect(sawHtml).toBe(false);
    expect(sawCode).toBe(true);
  });

  it("passes a fiddle fence through untouched", async () => {
    const source = '```tsx fiddle\nexport default makeScene2D(function* () {});\n```';
    const processor = unified().use(remarkParse).use(remarkCodeShell);
    const path = join(fixturesDir, "post.md");
    const tree = processor.parse({ path, cwd: fixturesDir, value: source }) as Root;
    const transformed = (await processor.run(tree, { path, cwd: fixturesDir, value: source })) as Root;
    let sawHtml = false;
    const codes: Code[] = [];
    visit(transformed, "html", () => {
      sawHtml = true;
    });
    visit(transformed, "code", (node: Code) => {
      codes.push(node);
    });
    expect(sawHtml).toBe(false);
    expect(codes).toHaveLength(1);
    expect(codes[0].lang).toBe("tsx");
    expect(codes[0].meta).toBe("fiddle");
    expect(codes[0].value).toBe("export default makeScene2D(function* () {});");
  });

  it("renders the same gnarly-content block identically under the MDX parser", async () => {
    const source = [
      '```ts',
      'const obj = { a: 1 };',
      'const fn = (x: number) => x < 1 && x > -1;',
      'const s = "a \'quote\' and a `backtick`";',
      '```',
    ].join('\n');
    const path = join(fixturesDir, "post.mdx");

    const mdProcessor = unified().use(remarkParse).use(remarkCodeShell);
    const mdTree = mdProcessor.parse({ path, cwd: fixturesDir, value: source }) as Root;
    const mdOut = (await mdProcessor.run(mdTree, { path, cwd: fixturesDir, value: source })) as Root;

    const mdxProcessor = unified().use(remarkParse).use(remarkMdx).use(remarkCodeShell);
    const mdxTree = mdxProcessor.parse({ path, cwd: fixturesDir, value: source }) as Root;
    const mdxOut = (await mdxProcessor.run(mdxTree, { path, cwd: fixturesDir, value: source })) as Root;

    const mdHtml: string[] = [];
    const mdxHtml: string[] = [];
    visit(mdOut, "html", (node: Html) => mdHtml.push(node.value));
    visit(mdxOut, "html", (node: Html) => mdxHtml.push(node.value));

    expect(mdHtml.length).toBe(1);
    expect(mdxHtml).toEqual(mdHtml);
  });

  it.each(["terminal", "term", "console", "shell-session", "shellsession"])(
    "passes a reserved lang %s fence through untouched",
    async (lang) => {
      const source = `\`\`\`${lang}\n$ echo hi\n\`\`\``;
      const processor = unified().use(remarkParse).use(remarkCodeShell);
      const path = join(fixturesDir, "post.md");
      const tree = processor.parse({ path, cwd: fixturesDir, value: source }) as Root;
      const transformed = (await processor.run(tree, { path, cwd: fixturesDir, value: source })) as Root;
      let sawHtml = false;
      const codes: Code[] = [];
      visit(transformed, "html", () => {
        sawHtml = true;
      });
      visit(transformed, "code", (node: Code) => {
        codes.push(node);
      });
      expect(sawHtml).toBe(false);
      expect(codes).toHaveLength(1);
      expect(codes[0].lang).toBe(lang);
      expect(codes[0].value).toBe("$ echo hi");
    },
  );
});
