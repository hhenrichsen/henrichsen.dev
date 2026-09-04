import type { PhrasingContent, Text } from "mdast";

/**
 * A `^[…]` run lifted out of phrasing content. remark-margin-footnotes
 * replaces every one of these with a numbered marker and a note.
 */
export interface InlineFootnote {
  type: "inlineFootnote";
  name: PhrasingContent[] | undefined;
  children: PhrasingContent[];
}

/** Phrasing nodes whose own children can hold a note. */
export const PHRASING_CONTAINERS = new Set([
  "emphasis",
  "strong",
  "delete",
  "link",
  "linkReference",
]);

const MAX_NAME_WORDS = 4;

// A kicker is a short run before `: `. Inline code and math are their own
// mdast nodes by the time this runs, so a colon inside either can never be
// read as a name boundary.
const NAME = /^([^:\n]+): /;

function text(value: string): Text {
  return { type: "text", value };
}

export function isInlineFootnote(node: { type: string }): node is InlineFootnote {
  return node.type === "inlineFootnote";
}

/**
 * Splits a `Name: body` kicker off the front of a note's content. The name
 * is at most four words, carries no colon, and must be followed by a space
 * and a body — anything else is ordinary text.
 */
export function splitNoteName(children: PhrasingContent[]): {
  name: PhrasingContent[] | undefined;
  body: PhrasingContent[];
} {
  const [first, ...rest] = children;
  if (first?.type !== "text") return { name: undefined, body: children };
  const match = NAME.exec(first.value);
  if (!match) return { name: undefined, body: children };
  const label = match[1].trim();
  if (label.length === 0 || label.split(/\s+/).length > MAX_NAME_WORDS) {
    return { name: undefined, body: children };
  }
  const remainder = first.value.slice(match[0].length);
  const body = remainder.length > 0 ? [text(remainder), ...rest] : rest;
  if (body.length === 0) return { name: undefined, body: children };
  return { name: [text(label)], body };
}

interface Position {
  index: number;
  offset: number;
}

// Bracket depth counts only text nodes: a `[` inside inline code, math, or a
// link's own label sits in another node and cannot close a note.
function findClose(children: PhrasingContent[], start: Position): Position | undefined {
  let depth = 1;
  for (let index = start.index; index < children.length; index++) {
    const node = children[index];
    if (node.type !== "text") continue;
    const from = index === start.index ? start.offset : 0;
    for (let offset = from; offset < node.value.length; offset++) {
      const char = node.value[offset];
      if (char === "[") depth++;
      else if (char === "]" && --depth === 0) return { index, offset };
    }
  }
  return undefined;
}

function collectBody(
  children: PhrasingContent[],
  start: Position,
  close: Position,
): PhrasingContent[] {
  const head = children[start.index] as Text;
  if (close.index === start.index) {
    return [text(head.value.slice(start.offset, close.offset))].filter((node) => node.value !== "");
  }
  const tail = children[close.index] as Text;
  const body: PhrasingContent[] = [];
  const lead = head.value.slice(start.offset);
  if (lead !== "") body.push(text(lead));
  body.push(...children.slice(start.index + 1, close.index));
  const rest = tail.value.slice(0, close.offset);
  if (rest !== "") body.push(text(rest));
  return body;
}

function makeNote(body: PhrasingContent[]): InlineFootnote {
  const { name, body: rest } = splitNoteName(body);
  return { type: "inlineFootnote", name, children: rest };
}

/**
 * Replaces every `^[…]` run in a phrasing array with an `inlineFootnote`
 * node, in document order. An unclosed `^[` stays literal text, and a note
 * that opens inside one node must close at the same nesting level.
 */
export function splitInlineFootnotes(children: PhrasingContent[]): PhrasingContent[] {
  const out: PhrasingContent[] = [];
  let index = 0;

  while (index < children.length) {
    const node = children[index];
    if (node.type !== "text") {
      if (PHRASING_CONTAINERS.has(node.type) && "children" in node) {
        node.children = splitInlineFootnotes(
          node.children as PhrasingContent[],
        ) as typeof node.children;
      }
      out.push(node);
      index++;
      continue;
    }

    let value = node.value;
    let emitFrom = 0;
    let searchFrom = 0;
    for (;;) {
      const open = value.indexOf("^[", searchFrom);
      if (open === -1) break;
      const start: Position = { index, offset: open + 2 };
      const close = findClose(children, start);
      if (!close) {
        searchFrom = open + 2;
        continue;
      }
      const before = value.slice(emitFrom, open);
      if (before !== "") out.push(text(before));
      out.push(makeNote(collectBody(children, start, close)) as unknown as PhrasingContent);
      index = close.index;
      value = (children[index] as Text).value;
      emitFrom = close.offset + 1;
      searchFrom = emitFrom;
    }
    const after = value.slice(emitFrom);
    if (after !== "") out.push(text(after));
    index++;
  }

  return out;
}
