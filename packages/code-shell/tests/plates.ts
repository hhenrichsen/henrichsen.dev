import { toHast } from "mdast-util-to-hast";
import { toHtml } from "hast-util-to-html";
import type { Nodes as MdastNodes } from "mdast";
import type { Nodes as HastNodes } from "hast";
import type { Node, Parent } from "unist";

/** Serializes one shaped plate the way the site's remark-to-rehype bridge does. */
export function plateHtml(node: Node): string {
  const hast = toHast(node as MdastNodes, { allowDangerousHtml: true });
  return hast ? toHtml(hast as HastNodes, { allowDangerousHtml: true }) : "";
}

/**
 * Every outermost shaped plate in a transformed tree, in document order,
 * serialized to HTML. A plate's own shaped children stay inside its markup.
 */
export function plates(tree: Node): string[] {
  const out: string[] = [];
  const walk = (node: Node): void => {
    for (const child of ((node as Parent).children ?? []) as Node[]) {
      if (child.type === "shaped") out.push(plateHtml(child));
      else walk(child);
    }
  };
  walk(tree);
  return out;
}
