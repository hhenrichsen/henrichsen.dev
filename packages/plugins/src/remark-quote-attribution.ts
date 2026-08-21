import type { BlockContent, Blockquote, Paragraph, PhrasingContent, Root, Text } from "mdast";
import type { Plugin } from "unified";
import { visit } from "unist-util-visit";
import { shape } from "./hast-shape";

interface Split {
  body: PhrasingContent[];
  attribution: PhrasingContent[];
}

function textNode(value: string): Text {
  return { type: "text", value };
}

// Finds the boundary between quote text and its attribution. A `--`
// anywhere but right after a line start isn't a match, and is left for
// rehypeTypeset to turn into an en dash later.
function splitAttribution(children: PhrasingContent[]): Split | null {
  for (let i = 0; i < children.length; i++) {
    const node = children[i];
    if (node.type !== "text") continue;

    const value = node.value;
    // A hard break (trailing double-space) becomes a `break` node instead
    // of a `\n`, putting the `--` at the start of the following text node.
    const afterHardBreak = i > 0 && children[i - 1].type === "break";
    let idx = -1;
    if ((i === 0 || afterHardBreak) && value.startsWith("--")) {
      idx = 0;
    } else {
      const match = value.match(/\n--/);
      if (match?.index !== undefined) idx = match.index + 1;
    }
    if (idx === -1) continue;

    const before = value.slice(0, idx).replace(/\n+$/, "");
    const after = value.slice(idx + 2).replace(/^[ \t]+/, "");

    // The break node itself must not survive into the body.
    const body: PhrasingContent[] = children.slice(0, afterHardBreak && idx === 0 ? i - 1 : i);
    if (before.length > 0) body.push(textNode(before));

    const attribution: PhrasingContent[] = [];
    if (after.length > 0) attribution.push(textNode(after));
    attribution.push(...children.slice(i + 1));

    return { body, attribution };
  }
  return null;
}

// Restructures a blockquote whose final line starts with `--` into a
// `<footer class="quote__attribution">`, stripping the `--` marker (CSS
// supplies a dash glyph via `::before`). Runs before rehypeTypeset would
// otherwise turn the bare `--` into an en dash.
export const remarkQuoteAttribution: Plugin<[], Root> = () => {
  return (tree) => {
    visit(tree, "blockquote", (blockquote: Blockquote) => {
      const last = blockquote.children[blockquote.children.length - 1];
      if (!last || last.type !== "paragraph") return;

      const split = splitAttribution(last.children);
      if (!split) return;

      const preceding = blockquote.children.slice(0, -1);
      // All of the attribution's phrasing goes in ONE span so it stays a
      // single inline run.
      const text = shape(
        "span",
        { className: ["quote__attribution-text"] },
        split.attribution,
      );
      const footer = shape("footer", { className: ["quote__attribution"] }, [
        text as unknown as PhrasingContent,
      ]);

      if (split.body.length === 0) {
        // Only a real match when an earlier paragraph carries the quote.
        if (preceding.length === 0) return;
        blockquote.children = [...preceding, footer as unknown as BlockContent];
        return;
      }

      const bodyParagraph: Paragraph = { type: "paragraph", children: split.body };
      blockquote.children = [...preceding, bodyParagraph, footer as unknown as BlockContent];
    });
  };
};

export default remarkQuoteAttribution;
