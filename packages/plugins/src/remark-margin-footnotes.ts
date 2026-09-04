import type {
  BlockContent,
  DefinitionContent,
  FootnoteDefinition,
  FootnoteReference,
  Heading,
  Paragraph,
  PhrasingContent,
  Root,
  RootContent,
} from "mdast";
import type { ContainerDirective } from "mdast-util-directive";
import type { Plugin } from "unified";
import type { VFile } from "vfile";
import { visit } from "unist-util-visit";
// Loads mdast-util-to-hast's Data augmentation (hName/hProperties).
import type {} from "mdast-util-to-hast";
import { shape, shapedText, textLeaf, type ShapedNode } from "./hast-shape";
import {
  isInlineFootnote,
  PHRASING_CONTAINERS,
  splitInlineFootnotes,
  splitNoteName,
  type InlineFootnote,
} from "./inline-footnotes";

type BlockChild = BlockContent | DefinitionContent;

interface CollectedNote {
  number: number;
  name: PhrasingContent[] | undefined;
  body: BlockChild[];
  // False when the page held nothing to host the marker. The collected row
  // then drops its back-link rather than pointing at an id nothing carries.
  marked: boolean;
  /** Markers minted so far — a reference note may be cited more than once. */
  markers: number;
}

function isLabelParagraph(node: BlockChild): node is Paragraph {
  return node.type === "paragraph" && node.data?.directiveLabel === true;
}

function isAside(node: RootContent): node is ContainerDirective {
  return node.type === "containerDirective" && node.name === "aside";
}

// remark-figure upgrades a paragraph to a <figure> only when an image is
// its ONLY child; appending a marker there would silently suppress that
// upgrade, so markers skip past it to the next candidate.
function isFigureParagraph(node: RootContent): node is Paragraph {
  return (
    node.type === "paragraph" && node.children.length === 1 && node.children[0]?.type === "image"
  );
}

function isMarkerHost(node: RootContent): node is Paragraph {
  if (node.type !== "paragraph") return false;
  if (node.data?.directiveLabel === true) return false;
  return !isFigureParagraph(node);
}

/**
 * Blocks a marker can ride instead of a paragraph: display math, a figure,
 * a table, a diagram. Each one is numbered downstream by
 * rehype-numbered-blocks, which is where the marker lands — on the caption
 * line, beside the kind chip.
 */
function isHostableBlock(node: RootContent): boolean {
  if (node.type === "math" || node.type === "table") return true;
  if (node.type === "code") return node.lang === "mermaid";
  return isFigureParagraph(node);
}

// The inline reference for note `n`: a real link to `#footnote-n` (the
// no-JS navigation target). With JS, the page script intercepts it below
// the margin-note breakpoint and opens the note as a card instead. A note
// cited twice mints a second marker with its own id, so both are real
// return targets; the collected row points back at the first.
function marker(n: number, occurrence: number): ShapedNode {
  const id = occurrence === 1 ? `footnote-ref-${n}` : `footnote-ref-${n}-${occurrence}`;
  return shape("sup", { className: ["footnote-marker"], dataTypesetIgnore: "true" }, [
    shape(
      "a",
      {
        className: ["footnote-marker__link"],
        id,
        href: `#footnote-${n}`,
        dataFootnote: String(n),
      },
      [textLeaf(String(n))],
    ),
  ]);
}

// Carries a block-hosted marker from here to rehype-numbered-blocks, which
// mints the caption line the marker belongs on. Left in flow untouched when
// the block ahead of it never becomes a numbered figure.
function hostCarrier(n: number, node: ShapedNode): ShapedNode {
  return shape("span", { className: ["footnote-host-marker"], dataFootnoteHost: String(n) }, [node]);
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

// Blocks whose children are phrasing content, and so can carry an inline
// note or a reference.
const PHRASING_PARENTS = new Set(["paragraph", "heading", "tableCell"]);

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

/** The margin note: the note's body in place, out of the running text. */
function marginNote(
  note: CollectedNote,
  name: PhrasingContent[] | undefined,
  body: BlockChild[],
): ShapedNode {
  return shape(
    "aside",
    {
      className: ["footnote-note"],
      id: `footnote-note-${note.number}`,
      dataFootnoteNote: String(note.number),
      dataPagefindIgnore: true,
    },
    [
      noteHeader({ ...note, name }),
      shape("div", { className: ["footnote-note__body"] }, body),
    ],
  );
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

function paragraph(children: PhrasingContent[]): Paragraph {
  return { type: "paragraph", children };
}

interface DefinitionEntry {
  name: PhrasingContent[] | undefined;
  body: BlockChild[];
  used: boolean;
}

/** Lifts every `[^id]: …` definition out of the tree, keyed by identifier. */
function takeDefinitions(tree: Root, warn: (message: string) => void): Map<string, DefinitionEntry> {
  const found: Array<{ node: FootnoteDefinition; parent: { children: RootContent[] } }> = [];
  visit(tree, "footnoteDefinition", (node: FootnoteDefinition, _index, parent) => {
    if (parent) found.push({ node, parent: parent as { children: RootContent[] } });
  });

  const definitions = new Map<string, DefinitionEntry>();
  for (const { node, parent } of found) {
    const at = parent.children.indexOf(node as unknown as RootContent);
    if (at !== -1) parent.children.splice(at, 1);
    if (definitions.has(node.identifier)) {
      warn(`duplicate footnote definition [^${node.identifier}] — the first one wins`);
      continue;
    }
    const body = flattenNestedAsides(node.children as BlockChild[]);
    const [first] = body;
    if (first?.type === "paragraph") {
      const { name, body: rest } = splitNoteName(first.children);
      if (name) {
        first.children = rest;
        definitions.set(node.identifier, { name, body, used: false });
        continue;
      }
    }
    definitions.set(node.identifier, { name: undefined, body, used: false });
  }
  return definitions;
}

/** Renders a reference nothing defines as the text the author typed. */
function plainReference(node: FootnoteReference): PhrasingContent {
  return { type: "text", value: `[^${node.label ?? node.identifier}]` };
}

/**
 * Turns every footnote form on a page into one numbered sequence: `:::aside`
 * directives, Pandoc `^[…]` inline notes, and GFM `[^id]` references.
 *
 * A note's body leaves the running text entirely, replaced by a mono
 * superscript marker, and renders in two places: as the margin note
 * (`<aside class="footnote-note">`, marked `data-pagefind-ignore` as the
 * presentational duplicate) beside the block it annotates, and in a
 * generated `## Footnotes` section as the print/no-JS target every marker
 * links to.
 *
 * Numbers follow the marker's own position in document order. A note
 * authored in block position — a `:::aside`, or a paragraph holding nothing
 * but one `^[…]` or `[^id]` — rides the caption line of the display math,
 * figure, table, or diagram directly above it when there is one, and
 * otherwise falls back to the end of the nearest preceding paragraph.
 *
 * Nested asides are flattened to plain prose before the outer note's body is
 * cloned, with no marker or row of their own; a `^[…]` inside a note body is
 * left as the text the author typed, for the same reason.
 */
export const remarkMarginFootnotes: Plugin<[], Root> = () => {
  return (tree, file: VFile) => {
    const where = file.path ? ` (${file.path})` : "";
    const warn = (message: string) => console.warn(`[footnotes] ${message}${where}`);

    const notes: CollectedNote[] = [];
    const byIdentifier = new Map<string, number>();
    const definitions = takeDefinitions(tree, warn);

    function open(name: PhrasingContent[] | undefined, body: BlockChild[]): CollectedNote {
      const note: CollectedNote = {
        number: notes.length + 1,
        // Two independent subtrees: an mdast node can't be shared across two
        // parents in a tree later remark passes still walk.
        name: name ? structuredClone(name) : undefined,
        body: structuredClone(body),
        marked: false,
        markers: 0,
      };
      notes.push(note);
      return note;
    }

    function nextMarker(note: CollectedNote): ShapedNode {
      note.marked = true;
      return marker(note.number, ++note.markers);
    }

    // A note and, the first time it is minted, the margin note that renders
    // its body beside the block it annotates.
    interface OpenedNote {
      note: CollectedNote;
      margin: ShapedNode | undefined;
    }

    function inlineNote(inline: InlineFootnote): OpenedNote {
      const body: BlockChild[] = [paragraph(inline.children)];
      const note = open(inline.name, body);
      return { note, margin: marginNote(note, inline.name, body) };
    }

    /** Numbers a reference, minting the note the first time it is cited. */
    function referenceNote(node: FootnoteReference): OpenedNote | undefined {
      const known = byIdentifier.get(node.identifier);
      if (known !== undefined) return { note: notes[known - 1], margin: undefined };
      const definition = definitions.get(node.identifier);
      if (!definition) {
        warn(`no definition for [^${node.identifier}] — rendered as plain text`);
        return undefined;
      }
      definition.used = true;
      const note = open(definition.name, definition.body);
      byIdentifier.set(node.identifier, note.number);
      return { note, margin: marginNote(note, definition.name, definition.body) };
    }

    function openedFrom(source: PhrasingContent): OpenedNote | undefined {
      if (isInlineFootnote(source)) return inlineNote(source as unknown as InlineFootnote);
      return referenceNote(source as FootnoteReference);
    }

    /**
     * Replaces every inline note and reference in one phrasing array with a
     * marker, and hands back the margin notes to place after the block.
     */
    function convertPhrasing(children: PhrasingContent[]): {
      children: PhrasingContent[];
      notes: ShapedNode[];
    } {
      const produced: ShapedNode[] = [];

      const walk = (list: PhrasingContent[]): PhrasingContent[] => {
        const out: PhrasingContent[] = [];
        for (const child of splitInlineFootnotes(list)) {
          if (isInlineFootnote(child) || child.type === "footnoteReference") {
            const opened = openedFrom(child);
            if (!opened) {
              out.push(plainReference(child as FootnoteReference));
              continue;
            }
            out.push(nextMarker(opened.note) as unknown as PhrasingContent);
            if (opened.margin) produced.push(opened.margin);
            continue;
          }
          if (PHRASING_CONTAINERS.has(child.type) && "children" in child) {
            child.children = walk(child.children as PhrasingContent[]) as typeof child.children;
          }
          out.push(child);
        }
        return out;
      };

      return { children: walk(children), notes: produced };
    }

    /** Collects the margin notes an ordinary block's phrasing produced. */
    function convertBlock(node: RootContent): ShapedNode[] {
      if (BLOCK_CONTAINERS.has(node.type) && "children" in node) {
        processBlocks(node as { children: RootContent[] });
        return [];
      }
      if (PHRASING_PARENTS.has(node.type) && "children" in node) {
        const converted = convertPhrasing(node.children as PhrasingContent[]);
        (node as { children: unknown[] }).children = converted.children;
        return converted.notes;
      }
      if ((node.type === "table" || node.type === "tableRow") && "children" in node) {
        return (node.children as RootContent[]).flatMap(convertBlock);
      }
      return [];
    }

    /** The `^[…]` or `[^id]` that is a paragraph's entire content. */
    function soloSource(
      node: RootContent,
    ): { paragraph: Paragraph; source: PhrasingContent } | undefined {
      if (node.type !== "paragraph" || node.data?.directiveLabel === true) return undefined;
      const [only, ...rest] = splitInlineFootnotes(node.children);
      if (rest.length > 0 || only === undefined) return undefined;
      if (isInlineFootnote(only) || only.type === "footnoteReference") {
        return { paragraph: node, source: only };
      }
      return undefined;
    }

    function processBlocks(container: { children: RootContent[] }): void {
      const source = container.children;
      const out: RootContent[] = [];
      // The numbered block a following note rides, and where its marker goes.
      let host: { at: number } | undefined;

      for (let index = 0; index < source.length; index++) {
        const node = source[index];

        // A note authored in block position rides the numbered block above
        // it when there is one, and otherwise takes the paragraph rule.
        const place = (note: CollectedNote) => {
          if (host) {
            out.splice(
              host.at++,
              0,
              hostCarrier(note.number, nextMarker(note)) as unknown as RootContent,
            );
            return;
          }
          note.marked = attachMarker(source, index, marker(note.number, note.markers + 1));
          if (note.marked) note.markers++;
        };

        const emit = (opened: OpenedNote) => {
          place(opened.note);
          if (opened.margin) out.push(opened.margin as unknown as RootContent);
        };

        if (isAside(node)) {
          const bodyChildren = [...node.children] as BlockChild[];
          const [first] = bodyChildren;
          const named = first !== undefined && isLabelParagraph(first);
          if (named) bodyChildren.shift();
          const name = named ? first.children : undefined;
          const flatBody = flattenNestedAsides(bodyChildren);
          const note = open(name, flatBody);
          emit({ note, margin: marginNote(note, name, flatBody) });
          continue;
        }

        const solo = soloSource(node);
        if (solo) {
          const opened = openedFrom(solo.source);
          if (opened) {
            emit(opened);
            continue;
          }
          solo.paragraph.children = [plainReference(solo.source as FootnoteReference)];
          out.push(node);
          host = undefined;
          continue;
        }

        const produced = convertBlock(node);
        out.push(node);
        out.push(...(produced as unknown as RootContent[]));
        host = isHostableBlock(node) ? { at: out.length - produced.length } : undefined;
      }

      container.children = out;
    }

    processBlocks(tree);

    // A reference left in a note body or a definition has no sequence to
    // join: the author's text stands instead of a link to nothing.
    visit(tree, "footnoteReference", (node: FootnoteReference, index, parent) => {
      if (!parent || index === undefined) return;
      warn(`[^${node.identifier}] outside the running text — rendered as plain text`);
      parent.children[index] = plainReference(node) as (typeof parent.children)[number];
    });

    for (const [identifier, entry] of definitions) {
      if (!entry.used) warn(`definition [^${identifier}] is never referenced`);
    }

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
