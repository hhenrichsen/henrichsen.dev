import type { Root, Table, TableCell } from "mdast";
import type { Parent } from "unist";
import type { Plugin } from "unified";
import { visit } from "unist-util-visit";
import { shape } from "./hast-shape";
import { mergeHProperties } from "./h-properties";

// Matches only when a cell's WHOLE content is one plain-text number, so a
// version string or a measurement with a unit stays in the prose face.
const NUMERIC_CELL = /^[+-]?\d{1,3}(?:,\d{3})*(?:\.\d+)?%?$|^[+-]?\d+(?:\.\d+)?%?$/;

function isNumericCell(cell: TableCell): boolean {
  const [only, ...rest] = cell.children;
  if (rest.length > 0 || only?.type !== "text") return false;
  return NUMERIC_CELL.test(only.value.trim());
}

// Wraps every table in a `<div class="table-wrap">` so it scrolls inside
// its own region instead of the page body — CSS alone can't insert that
// wrapper element, so this runs at the tree level.
export const remarkTableWrap: Plugin<[], Root> = () => {
  return (tree) => {
    const matches: Array<{ node: Table; parent: Parent; index: number }> = [];
    visit(tree, "table", (node: Table, index, parent) => {
      if (!parent || typeof index !== "number") return;
      // Row 0 is the header row; a header is a label even when it is a year.
      for (const row of node.children.slice(1)) {
        for (const cell of row.children) {
          if (!isNumericCell(cell)) continue;
          mergeHProperties(cell, { className: ["table-num"] });
        }
      }
      matches.push({ node, parent: parent as Parent, index });
    });

    for (const { node, parent, index } of matches) {
      parent.children[index] = shape("div", { className: ["table-wrap"] }, [node]);
    }
  };
};

export default remarkTableWrap;
