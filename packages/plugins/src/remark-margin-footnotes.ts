import type {
  BlockContent,
  DefinitionContent,
  Heading,
  Paragraph,
  PhrasingContent,
  Root,
  RootContent,
} from "mdast";
import type { ContainerDirective } from "mdast-util-directive";
import type { Plugin } from "unified";
import { visit } from "unist-util-visit";
// Loads mdast-util-to-hast's Data augmentation (hName/hProperties).
import type {} from "mdast-util-to-hast";
import { shape, shapedText, textLeaf, type ShapedNode } from "./hast-shape";

type BlockChild = BlockContent | DefinitionContent;

interface CollectedNote {
  number: number;
  name: PhrasingContent[] | undefined;
  body: BlockChild[];
  // False when the page held no paragraph to host the marker. The
  // collected row then drops its back-link rather than pointing at an id
  // nothing carries.
  marked: boolean;
}

function isLabelParagraph(node: BlockChild): node is Paragraph {
  return node.type === "paragraph" && node.data?.directiveLabel === true;
}

// remark-figure upgrades a paragraph to a <figure> only when an image is
// its ONLY child; appending a marker there would silently suppress that
// upgrade, so markers skip past it to the next candidate.
function isMarkerHost(node: RootContent): node is Paragraph {
  if (node.type !== "paragraph") return false;
  if (node.data?.directiveLabel === true) return false;
  return !(node.children.length === 1 && node.children[0]?.type === "image");
}

// The inline reference for note `n`: a real link to `#footnote-n` (the
// no-JS navigation target). With JS, the page script intercepts it below
// the margin-note breakpoint and opens the note as a card instead.
function marker(n: number): ShapedNode {
  return shape("sup", { className: ["footnote-marker"], dataTypesetIgnore: "true" }, [
    shape(
      "a",
      {
        className: ["footnote-marker__link"],
        id: `footnote-ref-${n}`,
        href: `#footnote-${n}`,
        dataFootnote: String(n),
      },
      [textLeaf(String(n))],
    ),
  ]);
}

// Nearest PRECEDING paragraph, else nearest following one — the fallback
// covers a note authored as a section's very first block.
function attachMarker(siblings: RootContent[], index: number, node: ShapedNode): boolean {
  for (let i = index - 1; i >= 0; i--) {
    const candidate = siblings[i];
    if (candidate && isMarkerHost(candidate)) {
      candidate.children.push(node as unknown as PhrasingContent);
      return true;
    }
  }
  for (let i = index + 1; i < siblings.length; i++) {
    const candidate = siblings[i];
    if (candidate && isMarkerHost(candidate)) {
      candidate.children.unshift(node as unknown as PhrasingContent);
      return true;
    }
  }
  return false;
}

// Node types that can hold block content, and therefore a nested directive.
const BLOCK_CONTAINERS = new Set([
  "blockquote",
  "list",
  "listItem",
  "containerDirective",
]);

// Replaces every nested `:::aside` in `children` with its own body,
// dropping the nested directive's label flag so what's left is plain
// prose. Runs before the outer note's body is cloned, so both copies match.
function flattenNestedAsides(children: BlockChild[]): BlockChild[] {
  const out: BlockChild[] = [];
  for (const child of children) {
    if (child.type === "containerDirective" && child.name === "aside") {
      const inner = flattenNestedAsides(child.children as BlockChild[]);
      for (const node of inner) {
        if (isLabelParagraph(node)) delete node.data?.directiveLabel;
        out.push(node);
      }
      continue;
    }
    if (BLOCK_CONTAINERS.has(child.type) && "children" in child) {
      child.children = flattenNestedAsides(child.children as BlockChild[]) as typeof child.children;
    }
    out.push(child);
  }
  return out;
}

function noteHeader(note: CollectedNote): ShapedNode {
  const label: ShapedNode[] = [
    shapedText("span", { className: ["footnote-note__number"] }, String(note.number)),
  ];
  if (note.name) {
    label.push(shape("span", { className: ["footnote-note__name"] }, note.name));
  }
  return shape("div", { className: ["footnote-note__header"] }, [
    shape("span", { className: ["footnote-note__dot"], ariaHidden: "true" }, []),
    shape("span", { className: ["footnote-note__label"] }, label),
    // A real button, not a label — a tap inside the card is otherwise
    // ignored. CSS hides it outside card mode.
    shapedText(
      "button",
      {
        type: "button",
        className: ["footnote-note__dismiss"],
        dataFootnoteDismiss: "true",
      },
      "TAP TO DISMISS",
    ),
  ]);
}

function collectedRow(note: CollectedNote): ShapedNode {
  const meta: ShapedNode[] = [];
  if (note.name) {
    meta.push(shape("span", { className: ["footnote__name"] }, note.name));
  }
  if (note.marked) {
    meta.push(
      shapedText(
        "a",
        { className: ["footnote__back"], href: `#footnote-ref-${note.number}` },
        "↩ back to text",
      ),
    );
  }

  return shape(
    "div",
    { className: ["footnote"], id: `footnote-${note.number}` },
    [
      shapedText(
        "span",
        { className: ["footnote__number"], ariaHidden: "true" },
        String(note.number),
      ),
      shape("div", { className: ["footnote__content"] }, [
        shape("div", { className: ["footnote__meta"] }, meta),
        shape("div", { className: ["footnote__body"] }, note.body),
      ]),
    ],
  );
}

// Turns `:::aside` / `:::aside[Name]` container directives into numbered
// footnotes. The note's body leaves the running text entirely, replaced by
// a mono superscript marker, and renders in two places: in place of the
// directive as the margin note (`<aside class="footnote-note">`, marked
// `data-pagefind-ignore` as the presentational duplicate), and in a
// generated `## Footnotes` section as the print/no-JS target every marker
// links to. Nested asides are flattened to plain prose before the outer
// note's body is cloned, with no marker or row of their own.
export const remarkMarginFootnotes: Plugin<[], Root> = () => {
  return (tree) => {
    const notes: CollectedNote[] = [];

    visit(tree, "containerDirective", (directive: ContainerDirective, index, parent) => {
      if (directive.name !== "aside") return;
      if (index === undefined || !parent) return;

      const number = notes.length + 1;
      const bodyChildren = [...directive.children];
      const [first] = bodyChildren;
      const named = first !== undefined && isLabelParagraph(first);
      if (named) bodyChildren.shift();
      const flatBody = flattenNestedAsides(bodyChildren);

      const note: CollectedNote = {
        number,
        // Two independent subtrees: an mdast node can't be shared across two
        // parents in a tree later remark passes still walk.
        name: named ? structuredClone(first.children) : undefined,
        body: structuredClone(flatBody),
        marked: attachMarker(parent.children, index, marker(number)),
      };
      notes.push(note);

      const data = directive.data ?? (directive.data = {});
      data.hName = "aside";
      data.hProperties = {
        className: ["footnote-note"],
        id: `footnote-note-${number}`,
        dataFootnoteNote: String(number),
        dataPagefindIgnore: true,
      };
      directive.children = [
        noteHeader({ ...note, name: named ? first.children : undefined }),
        shape("div", { className: ["footnote-note__body"] }, flatBody),
      ] as unknown as BlockChild[];
    });

    if (notes.length === 0) return;

    const heading: Heading = {
      type: "heading",
      depth: 2,
      children: [{ type: "text", value: "Footnotes" }],
    };
    const section = shape(
      "div",
      { className: ["footnotes"] },
      notes.map(collectedRow),
    );
    tree.children.push(heading, section as unknown as RootContent);
  };
};

export default remarkMarginFootnotes;
