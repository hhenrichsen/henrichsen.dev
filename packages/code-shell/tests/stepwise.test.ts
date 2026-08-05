import { describe, it, expect } from "vitest";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkDirective from "remark-directive";
import type { Root, Html } from "mdast";
import { visit } from "unist-util-visit";
import { remarkStepwise } from "../src/stepwise";

async function render(source: string): Promise<Html[]> {
  const processor = unified().use(remarkParse).use(remarkDirective).use(remarkStepwise);
  const tree = processor.parse(source) as Root;
  const transformed = (await processor.run(tree)) as Root;
  const htmlNodes: Html[] = [];
  visit(transformed, "html", (node: Html) => htmlNodes.push(node));
  return htmlNodes;
}

const STEPWISE = [
  ':::stepwise{title="step 1"}',
  "```ts",
  "const state = { x: 1 };",
  "```",
  "```ts",
  "const x = 1;",
  "step();",
  "```",
  ":::",
].join("\n");

describe("remarkStepwise", () => {
  it("replaces the directive with a single figure.stepwise html node", async () => {
    const nodes = await render(STEPWISE);
    expect(nodes.length).toBe(1);
    expect(nodes[0].value).toContain('<figure class="stepwise">');
  });

  it("renders the first fence as the state pane and the second as the source pane", async () => {
    const [node] = await render(STEPWISE);
    expect(node.value).toContain('stepwise__pane stepwise__state');
    expect(node.value).toContain('stepwise__pane stepwise__src');
    expect(node.value).toContain("state");
    expect(node.value).toContain("step");
  });

  it("stamps data-line on source pane lines", async () => {
    const [node] = await render(STEPWISE);
    expect(node.value).toContain('data-line="1"');
    expect(node.value).toContain('data-line="2"');
  });

  it("marks {N} meta lines as data-active", async () => {
    const source = [
      ':::stepwise',
      "```ts",
      "const state = {};",
      "```",
      "```ts {2}",
      "const x = 1;",
      "step();",
      "```",
      ":::",
    ].join("\n");
    const [node] = await render(source);
    const srcPane = node.value.slice(node.value.indexOf("stepwise__src"));
    expect(srcPane).toMatch(/data-line="2"[^>]*data-active="true"/);
    expect(srcPane).not.toMatch(/data-line="1"[^>]*data-active="true"/);
  });

  it("appends an empty active row for an active line number past the source's end", async () => {
    const source = [
      ':::stepwise',
      "```ts",
      "const state = {};",
      "```",
      "```ts {5}",
      "const x = 1;",
      "```",
      ":::",
    ].join("\n");
    const [node] = await render(source);
    expect(node.value).toContain('<span class="line" data-line="5" data-active="true"></span>');
  });

  it("renders the title attribute in the header bar", async () => {
    const [node] = await render(STEPWISE);
    expect(node.value).toContain('<header class="stepwise__bar">');
    expect(node.value).toContain('<span class="stepwise__title">step 1</span>');
  });

  it("renders no header when title is absent", async () => {
    const source = [
      ':::stepwise',
      "```ts",
      "const state = {};",
      "```",
      "```ts",
      "const x = 1;",
      "```",
      ":::",
    ].join("\n");
    const [node] = await render(source);
    expect(node.value).not.toContain("stepwise__bar");
  });

  it("leaves a non-stepwise directive untouched", async () => {
    const source = [
      ':::note',
      "some content",
      ":::",
    ].join("\n");
    const processor = unified().use(remarkParse).use(remarkDirective).use(remarkStepwise);
    const tree = processor.parse(source) as Root;
    const transformed = (await processor.run(tree)) as Root;
    let sawHtml = false;
    let sawDirective = false;
    visit(transformed, (node) => {
      if (node.type === "html") sawHtml = true;
      if (node.type === "containerDirective") sawDirective = true;
    });
    expect(sawHtml).toBe(false);
    expect(sawDirective).toBe(true);
  });
});

describe("stepwise active-line hardening", () => {
  it("terminates and stays bounded on a runaway range", async () => {
    const source = [
      ":::stepwise",
      "```ts",
      "state",
      "```",
      "```ts {1-999999999999999}",
      "const x = 1;",
      "```",
      ":::",
    ].join("\n");
    const [html] = await render(source);
    expect(html.value.length).toBeLessThan(20000);
    expect(html.value).not.toContain('data-active="true"');
  });

  it("caps accepted active lines at the bound", async () => {
    const source = [
      ":::stepwise",
      "```ts",
      "state",
      "```",
      "```ts {2,501}",
      "const x = 1;",
      "```",
      ":::",
    ].join("\n");
    const [html] = await render(source);
    expect(html.value).toContain('data-line="2" data-active="true"');
    expect(html.value).not.toContain('data-line="501"');
  });

  it("ignores braces inside quoted values and named ranges when picking active lines", async () => {
    const source = [
      ":::stepwise",
      "```ts",
      "state",
      "```",
      '```ts title="demo {7}" focus={4} {2}',
      "const a = 1;",
      "const b = 2;",
      "```",
      ":::",
    ].join("\n");
    const [html] = await render(source);
    expect(html.value).toContain('data-line="2" data-active="true"');
    expect(html.value).not.toContain('data-line="7"');
    expect(html.value).not.toContain('data-line="4" data-active="true"');
  });
});
