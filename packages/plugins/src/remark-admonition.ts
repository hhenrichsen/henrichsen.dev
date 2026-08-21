import type { BlockContent, DefinitionContent, Paragraph, Root } from "mdast";
import type { ContainerDirective } from "mdast-util-directive";
import type { Plugin } from "unified";
import { visit } from "unist-util-visit";
// Loads mdast-util-to-hast's Data augmentation (hName/hProperties).
import type {} from "mdast-util-to-hast";
import { shape, shapedText, type ShapedNode } from "./hast-shape";

// Mono uppercase microlabel per kind; also the `admonition--<name>` class
// modifier CSS uses to map a color. The `:::warning` directive name stays
// as authored, but its displayed label reads CAUTION.
const KINDS = new Map<string, string>([
  ["note", "NOTE"],
  ["tip", "TIP"],
  ["warning", "CAUTION"],
  ["danger", "DANGER"],
  ["info", "INFO"],
]);

function isLabelParagraph(node: BlockContent | DefinitionContent): node is Paragraph {
  return node.type === "paragraph" && node.data?.directiveLabel === true;
}

// Turns `:::note`/`:::tip`/`:::warning`/`:::danger`/`:::info` container
// directives into a bordered callout. An optional custom title —
// `:::note[Custom title]` — arrives as the directive's first child, a
// paragraph flagged `data.directiveLabel` by mdast-util-directive.
export const remarkAdmonition: Plugin<[], Root> = () => {
  return (tree) => {
    visit(tree, "containerDirective", (directive: ContainerDirective) => {
      const kindLabel = KINDS.get(directive.name);
      if (!kindLabel) return;

      const data = directive.data ?? (directive.data = {});
      data.hName = "div";
      data.hProperties = {
        className: ["admonition", `admonition--${directive.name}`],
        dataKind: directive.name,
      };

      const bodyChildren = [...directive.children];
      let titleNode: ShapedNode | undefined;
      const [first] = bodyChildren;
      if (first && isLabelParagraph(first)) {
        bodyChildren.shift();
        titleNode = shape("span", { className: ["admonition__title"] }, first.children);
      }

      const header = shape("div", { className: ["admonition__header"] }, [
        shape("span", { className: ["admonition__dot"], ariaHidden: "true" }, []),
        shapedText("span", { className: ["admonition__kind"] }, kindLabel),
        ...(titleNode ? [titleNode] : []),
      ]);
      const body = shape("div", { className: ["admonition__body"] }, bodyChildren);

      directive.children = [header, body] as unknown as Array<BlockContent | DefinitionContent>;
    });
  };
};

export default remarkAdmonition;
