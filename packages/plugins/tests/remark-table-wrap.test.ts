import { describe, it, expect } from "vitest";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkRehype from "remark-rehype";
import rehypeStringify from "rehype-stringify";
import { visit } from "unist-util-visit";
import type { Root } from "mdast";
import { remarkTableWrap } from "../src/remark-table-wrap";

async function renderHtml(source: string): Promise<string> {
  const processor = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkTableWrap)
    .use(remarkRehype)
    .use(rehypeStringify);
  const file = await processor.process(source);
  return String(file);
}

const TABLE = ["| A | B |", "| --- | ---: |", "| 1 | 2 |"].join("\n");

describe("remarkTableWrap", () => {
  it("wraps a table in a .table-wrap div", async () => {
    const html = await renderHtml(TABLE);
    expect(html).toContain('<div class="table-wrap"><table>');
  });

  it("keeps the table's own structure (thead/tbody) and alignment attrs intact", async () => {
    const html = await renderHtml(TABLE);
    expect(html).toContain("<thead>");
    expect(html).toContain("<tbody>");
    expect(html).toContain('align="right"');
  });

  it("wraps every table on the page independently", async () => {
    const html = await renderHtml([TABLE, "", TABLE].join("\n"));
    expect((html.match(/class="table-wrap"/g) ?? []).length).toBe(2);
  });
});

describe("remarkTableWrap — numeric cells", () => {
  async function cells(rows: string[]): Promise<string> {
    return renderHtml(["| A | B |", "| --- | --- |", ...rows].join("\n"));
  }

  it("marks a body cell whose whole content is a plain number", async () => {
    const html = await cells(["| 3 | 5000 |"]);
    expect((html.match(/class="table-num"/g) ?? []).length).toBe(2);
  });

  it("accepts signs, decimals, thousands separators and percents", async () => {
    const html = await cells(["| -2 | 1,024 |", "| 99.5% | +7 |"]);
    expect((html.match(/class="table-num"/g) ?? []).length).toBe(4);
  });

  it("leaves prose, mixed content and code spans in the prose face", async () => {
    const html = await cells(["| 3 retries | seconds |", "| `5` | v1.4.2 |"]);
    expect(html).not.toContain("table-num");
  });

  it("never marks a header cell, even one that is a bare number", async () => {
    const html = await renderHtml(["| 2026 | B |", "| --- | --- |", "| 1 | x |"].join("\n"));
    expect((html.match(/class="table-num"/g) ?? []).length).toBe(1);
    expect(html).toContain("<th>2026</th>");
  });
});

describe("remarkTableWrap — pre-existing cell metadata", () => {
  it("merges the numeric class into hProperties an earlier plugin set", async () => {
    function stampCells() {
      return (tree: Root) => {
        visit(tree, "tableCell", (node) => {
          const data = node.data ?? (node.data = {});
          data.hProperties = { className: ["stamped"], id: "cell-x", dataFlag: "yes" };
        });
      };
    }
    const html = String(
      await unified()
        .use(remarkParse)
        .use(remarkGfm)
        .use(stampCells)
        .use(remarkTableWrap)
        .use(remarkRehype)
        .use(rehypeStringify)
        .process(TABLE),
    );
    expect(html).toContain('class="stamped table-num"');
    expect(html).toContain('id="cell-x"');
    expect(html).toContain('data-flag="yes"');
  });
});
