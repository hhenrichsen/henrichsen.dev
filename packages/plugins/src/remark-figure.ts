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

// Upgrades a paragraph whose entire content is a single image into a
// `<figure>` with a mono `FIG NN` prefix. The number itself is filled in
// downstream by rehype-numbered-blocks, which counts every kind that shares
// the FIG sequence.
export const remarkFigure: Plugin<[], Root> = () => {
  return (tree) => {
    visit(tree, (node) => {
      if (isAsideSubtree(node)) return SKIP;
      if (node.type !== "paragraph") return;
      if (!isSoleImage(node.children)) return;
      const [image] = node.children;

      const data = node.data ?? (node.data = {});
      data.hName = "figure";
      mergeHProperties(node, { className: ["prose-figure"] });

      const number = shape("span", { className: ["prose-figure__number"] }, []);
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
