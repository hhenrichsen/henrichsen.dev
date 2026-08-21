import type { Root } from "mdast";
import type { Plugin } from "unified";
import { visit } from "unist-util-visit";

interface AstroFileData {
  astro?: {
    frontmatter?: Record<string, unknown>;
  };
}

// Marks `hasMath` on the compiled page's remarkPluginFrontmatter whenever
// remark-math produced at least one math/inlineMath node — real math,
// never a `$`-lookalike sitting inert inside a code span or fence (those
// never become math nodes in the first place). Post.astro reads this via
// `render(post)`'s `remarkPluginFrontmatter` to decide whether to ship
// KaTeX's CSS, so a mathless page's HTML references none of it.
export const remarkMathFlag: Plugin<[], Root> = () => {
  return (tree, file) => {
    let hasMath = false;
    visit(tree, (node) => {
      if (node.type === "math" || node.type === "inlineMath") {
        hasMath = true;
        return false;
      }
    });
    if (!hasMath) return;
    const data = file.data as AstroFileData;
    data.astro ??= {};
    data.astro.frontmatter ??= {};
    data.astro.frontmatter.hasMath = true;
  };
};
