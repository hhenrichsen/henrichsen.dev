import type { Image, PhrasingContent, Root } from "mdast";
import type { Plugin } from "unified";
import { SKIP, visit } from "unist-util-visit";
// Loads mdast-util-to-hast's Data augmentation (hName/hProperties).
import type {} from "mdast-util-to-hast";
import { shape, shapedText } from "./hast-shape";
import { mergeHProperties } from "./h-properties";

function isSoleImage(children: PhrasingContent[]): children is [Image] {
  return children.length === 1 && children[0].type === "image";
}

// remark-margin-footnotes clones an aside's body into two subtrees (margin note and
// collected footnote row); a figure inside one would be numbered twice.
// Mirrors rehype-numbered-blocks' SKIPPED_SUBTREES at the remark stage.
const ASIDE_SUBTREES = new Set(["footnote-note", "footnotes"]);

function isAsideSubtree(node: { data?: { hProperties?: Record<string, unknown> } }): boolean {
  const className = node.data?.hProperties?.className;
  if (!Array.isArray(className)) return false;
  return className.some((c) => typeof c === "string" && ASIDE_SUBTREES.has(c));
}

function figureNumber(count: number): string {
  return `FIG ${String(count).padStart(2, "0")}`;
}

// Upgrades a paragraph whose entire content is a single image into a
// `<figure>` with a mono `FIG NN` prefix. The counter lives inside the
// per-file transformer, not the plugin's outer closure, since Astro reuses
// one processor instance across every page it compiles.
export const remarkFigure: Plugin<[], Root> = () => {
  return (tree) => {
    let count = 0;
    visit(tree, (node) => {
      if (isAsideSubtree(node)) return SKIP;
      if (node.type !== "paragraph") return;
      if (!isSoleImage(node.children)) return;
      const [image] = node.children;
      count++;

      const data = node.data ?? (node.data = {});
      data.hName = "figure";
      mergeHProperties(node, { className: ["prose-figure"] });

      const number = shapedText(
        "span",
        { className: ["prose-figure__number"] },
        figureNumber(count),
      );
      const captionChildren = [number, ...(image.title
        ? [shapedText("span", { className: ["prose-figure__caption-text"] }, image.title)]
        : [])];
      const caption = shape(
        "figcaption",
        { className: ["prose-figure__caption"] },
        captionChildren,
      );
      node.children = [...node.children, caption as unknown as PhrasingContent];
    });
  };
};

export default remarkFigure;
