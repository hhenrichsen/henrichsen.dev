import { describe, it, expect } from "vitest";
import { unified } from "unified";
import remarkParse from "remark-parse";
import type { Root, Html } from "mdast";
import { visit } from "unist-util-visit";
import { remarkTerminal } from "../src/terminal";

async function render(source: string): Promise<string> {
  const processor = unified().use(remarkParse).use(remarkTerminal);
  const tree = processor.parse(source) as Root;
  const transformed = (await processor.run(tree)) as Root;
  const htmlNodes: string[] = [];
  visit(transformed, "html", (node: Html) => htmlNodes.push(node.value));
  expect(htmlNodes.length).toBe(1);
  return htmlNodes[0];
}

describe("remarkTerminal", () => {
  it("classifies a $ prompt line as a command with data-cmd and data-prompt", async () => {
    const html = await render("```terminal\n$ ls\n```");
    expect(html).toContain('data-cmd="true"');
    expect(html).toContain('data-prompt="$"');
    expect(html).toContain(">ls<");
  });

  it("classifies a line with no prompt glyph as plain output", async () => {
    const html = await render("```terminal\n$ ls\nREADME.md\n```");
    expect(html).toContain('<span class="terminal__line">README.md</span>');
  });

  it.each(["#", "❯", "➜"])("classifies a %s prompt line as a command", async (glyph) => {
    const html = await render(`\`\`\`terminal\n${glyph} whoami\n\`\`\``);
    expect(html).toContain(`data-prompt="${glyph}"`);
  });

  it("does not classify a bare $ inside output text as a command", async () => {
    const html = await render("```terminal\ncost is $5\n```");
    expect(html).not.toContain('data-cmd="true"');
    expect(html).toContain("cost is $5");
  });

  it("echoes the first prompt glyph on the trailing cursor line", async () => {
    const html = await render("```terminal\n# whoami\n$ ls\n```");
    expect(html).toContain('terminal__cursorline" data-prompt="#"');
  });

  it("marks the cursor line aria-hidden", async () => {
    const html = await render("```terminal\n$ ls\n```");
    expect(html).toContain('terminal__cursorline" data-prompt="$" aria-hidden="true"');
  });

  it("renders no copy button and no cursor line when there is no prompt", async () => {
    const html = await render("```terminal\njust some output\n```");
    expect(html).not.toContain("terminal__copy");
    expect(html).not.toContain("terminal__cursorline");
  });

  it("renders a copy button when at least one prompt exists", async () => {
    const html = await render("```terminal\n$ ls\n```");
    expect(html).toContain('<button class="terminal__copy" type="button">Copy</button>');
  });

  it("renders the title from title=\"...\" meta", async () => {
    const html = await render('```terminal title="deploy"\n$ ls\n```');
    expect(html).toContain('<span class="terminal__title">deploy</span>');
  });

  it("renders no title span when title meta is absent", async () => {
    const html = await render("```terminal\n$ ls\n```");
    expect(html).not.toContain("terminal__title");
  });

  it("escapes a <script> tag inside output", async () => {
    const html = await render("```terminal\n<script>alert(1)</script>\n```");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it.each(["terminal", "term", "console", "shell-session", "shellsession"])(
    "renders the %s fence lang as a terminal figure",
    async (lang) => {
      const html = await render(`\`\`\`${lang}\n$ ls\n\`\`\``);
      expect(html).toContain('<figure class="terminal">');
    },
  );

  // remark-parse normalizes line endings itself, so these two feed the
  // transformer a hand-built code node to exercise the plugin's own handling.
  const renderNode = (value: string): string => {
    const tree: Root = {
      type: "root",
      children: [{ type: "code", lang: "terminal", meta: null, value }],
    };
    const transformed = unified().use(remarkTerminal).runSync(tree) as Root;
    const child = transformed.children[0];
    if (child.type !== "html") throw new Error("expected html node");
    return child.value;
  };

  it("normalizes CRLF and lone-CR line endings from the raw node value", () => {
    const html = renderNode("$ ls\r\nREADME.md\rdone");
    expect(html).toContain('data-cmd="true"');
    expect(html).toContain('<span class="terminal__line">README.md</span>');
    expect(html).toContain('<span class="terminal__line">done</span>');
    expect(html).not.toContain("\r");
  });

  it("strips leading and trailing blank lines from the raw node value", () => {
    const html = renderNode("\n  \n$ ls\nout\n \n\n");
    const body = html.slice(html.indexOf('<code class="terminal__code">'));
    expect(body).toContain('data-cmd="true"');
    const lineCount = (body.match(/class="terminal__line"/g) ?? []).length;
    expect(lineCount).toBe(2);
    expect(body).toContain("terminal__cursorline");
  });

  it("leaves the SHELL tag and rule present regardless of prompt state", async () => {
    const html = await render("```terminal\njust output\n```");
    expect(html).toContain('<span class="terminal__tag">[ SHELL ]</span>');
    expect(html).toContain('terminal__rule');
  });
});
