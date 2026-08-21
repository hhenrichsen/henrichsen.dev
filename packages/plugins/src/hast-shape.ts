import type { Node } from "unist";

// A generic mdast node that becomes a specific hast element via
// mdast-util-to-hast's `data.hName`/`data.hProperties` override. Its `type`
// isn't a recognized mdast type, so the default-unknown-node handler runs
// and still recurses into `children` through the normal per-node handlers —
// nested prose (paragraphs, links, emphasis) renders normally, which is
// what lets rehypeTypeset and the KaTeX/quote-curling passes reach inside.
export interface ShapedNode extends Node {
  type: "shaped";
  data: { hName: string; hProperties?: Record<string, unknown> };
  children: Node[];
}

export interface TextLeaf extends Node {
  type: "text";
  value: string;
}

export function shape(
  hName: string,
  hProperties: Record<string, unknown> | undefined,
  children: Node[],
): ShapedNode {
  return {
    type: "shaped",
    data: hProperties ? { hName, hProperties } : { hName },
    children,
  };
}

export function textLeaf(value: string): TextLeaf {
  return { type: "text", value };
}

export function shapedText(
  hName: string,
  hProperties: Record<string, unknown> | undefined,
  value: string,
): ShapedNode {
  return shape(hName, hProperties, [textLeaf(value)]);
}
