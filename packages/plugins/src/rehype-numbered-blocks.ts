import type { Root } from "hast";
import type { Plugin } from "unified";
import { classListOf } from "./class-list";

// One numbering pass over the compiled hast tree, decorating figures that
// several different emitters produced (remark-figure, remark-table-wrap,
// code-shell, remark-motion-canvas, remark-derivation), recognized by class
// so the numbering scheme stays in ONE place.

// mc/fiddle frames come through the MDX pipeline as `mdxJsxFlowElement`
// nodes (attributes, not properties) while everything else is a plain hast
// `element` — the same dual shape rehype-typeset already walks.
interface GenericNode {
  type: string;
  tagName?: string;
  name?: string | null;
  properties?: Record<string, unknown>;
  attributes?: Array<{ type?: string; name?: string; value?: unknown }>;
  children?: unknown[];
  value?: string;
}

interface FigureKind {
  /** Class that identifies the figure's outermost element. */
  match: string;
  /** Mono word the chip and the anchor id are built from. */
  label: string;
  /** Anchor id prefix — `code` yields `#code-01`. */
  prefix: string;
  /**
   * How the caption line attaches:
   * - `wrap` — the plate is its own outermost element, so it gains a
   *   `figure.figure-block` wrapper that holds the plate and the line.
   * - `figure` — the plate already sits inside a `<figure>` of its own; the
   *   line is appended there, absorbing the figure's existing caption.
   * - `caption` — the kind already renders a caption line; it gains the
   *   shared anatomy instead of a second one.
   */
  placement: "wrap" | "figure" | "caption";
  /** Class of the existing caption element a `figure` kind absorbs. */
  caption?: string;
  /**
   * Only matched when the element sits in flow position. KaTeX renders a
   * failed formula as `.katex-error` whether the source was display or
   * inline math, and an inline failure inside a paragraph is prose, not a
   * numbered equation.
   */
  blockOnly?: boolean;
}

// Per-kind counters and labels, rather than one page-wide sequence: each
// kind's ordinals stay stable when a figure of some other kind is inserted
// above them.
const KINDS: FigureKind[] = [
  { match: "prose-figure", label: "FIG", prefix: "fig", placement: "caption" },
  { match: "table-wrap", label: "TABLE", prefix: "table", placement: "wrap" },
  {
    match: "prose-diagram",
    label: "DIA",
    prefix: "dia",
    placement: "figure",
    caption: "prose-diagram__caption",
  },
  // Ahead of `mc-figure`: a scene with no duration is a picture, and it
  // takes a picture's ordinal rather than an animation's.
  {
    match: "mc-static-figure",
    label: "FIG",
    prefix: "fig",
    placement: "figure",
    caption: "mc-caption",
  },
  { match: "mc-figure", label: "ANIM", prefix: "anim", placement: "figure", caption: "mc-caption" },
  {
    match: "fiddle-figure",
    label: "FIDDLE",
    prefix: "fiddle",
    placement: "figure",
    caption: "fiddle-caption",
  },
  // Ahead of `code-shell`: a result frame's code pane and its output pane
  // are one referenceable unit, and a caption line between them would split
  // a joined plate in half.
  { match: "code-tour", label: "CODE", prefix: "code", placement: "wrap" },
  { match: "code-result", label: "CODE", prefix: "code", placement: "wrap" },
  { match: "code-shell", label: "CODE", prefix: "code", placement: "wrap" },
  { match: "terminal", label: "TERM", prefix: "term", placement: "wrap" },
  { match: "stepwise", label: "STEP", prefix: "step", placement: "wrap" },
  {
    match: "transclude",
    label: "REF",
    prefix: "ref",
    placement: "figure",
    caption: "transclude__caption",
  },
  { match: "katex-display", label: "EQ", prefix: "eq", placement: "wrap" },
  { match: "katex-error", label: "EQ", prefix: "eq", placement: "wrap", blockOnly: true },
];

// Parents whose element children are flow content. Anything else (a
// paragraph, a heading, an inline wrapper) holds phrasing, where a
// `blockOnly` kind is a false positive.
const FLOW_PARENTS = new Set([
  "root",
  "div",
  "section",
  "article",
  "main",
  "blockquote",
  "aside",
  "li",
]);

// An aside's body is cloned into two subtrees by remark-margin-footnotes (the margin
// note and its collected footnote row), so numbering furniture inside one
// would mint the same id twice and put the ordinals out of reading order in
// the collected section. Neither subtree is descended into.
const SKIPPED_SUBTREES = new Set(["footnote-note", "footnotes"]);

/** remark-margin-footnotes' carrier for a marker that rides a caption line. */
const HOST_MARKER = "footnote-host-marker";

function isElementLike(node: GenericNode): boolean {
  return (
    node.type === "element" ||
    node.type === "mdxJsxFlowElement" ||
    node.type === "mdxJsxTextElement"
  );
}

function setProperty(node: GenericNode, name: string, value: string): void {
  if (node.type === "element") {
    const properties = node.properties ?? (node.properties = {});
    properties[name] = value;
    return;
  }
  const attributes = node.attributes ?? (node.attributes = []);
  attributes.push({ type: "mdxJsxAttribute", name, value });
}

/**
 * Retags an element in place. `findByClass` walks both node shapes, so what
 * it hands back can be either a hast element (`tagName`) or an MDX JSX node
 * (`name`) — writing only `tagName` on the latter leaves the original tag
 * standing and silently drops the promotion.
 */
function retag(node: GenericNode, tagName: string): void {
  if (node.type === "element") {
    node.tagName = tagName;
    return;
  }
  node.name = tagName;
}

function addClass(node: GenericNode, className: string): void {
  if (node.type === "element") {
    const properties = node.properties ?? (node.properties = {});
    const existing = properties.className;
    const list = Array.isArray(existing)
      ? existing.map(String)
      : typeof existing === "string"
        ? existing.split(/\s+/).filter(Boolean)
        : [];
    properties.className = [...list, className];
    return;
  }
  const attributes = node.attributes ?? (node.attributes = []);
  const attr = attributes.find((a) => a.name === "class" || a.name === "className");
  if (attr && typeof attr.value === "string") {
    attr.value = `${attr.value} ${className}`;
    return;
  }
  attributes.push({ type: "mdxJsxAttribute", name: "class", value: className });
}

function ordinal(count: number): string {
  return String(count).padStart(2, "0");
}

/** Finds the first descendant carrying `className`, breadth-first from `node`. */
function findByClass(node: GenericNode, className: string): GenericNode | undefined {
  const queue: GenericNode[] = [node];
  while (queue.length > 0) {
    const current = queue.shift()!;
    const children = current.children;
    if (!Array.isArray(children)) continue;
    for (const raw of children) {
      const child = raw as GenericNode;
      if (!child || typeof child !== "object" || !isElementLike(child)) continue;
      if (classListOf(child).includes(className)) return child;
      queue.push(child);
    }
  }
  return undefined;
}

/**
 * The number chip: a self-link to its own figure, so clicking it puts the
 * anchor in the URL bar the way the heading anchors do. The ordinal is
 * chrome, so it stays out of the search index; an authored caption beside
 * it is prose and stays in.
 */
function chip(text: string, href: string, extraClass?: string): GenericNode {
  const className = extraClass ? ["figure-number", extraClass] : ["figure-number"];
  return {
    type: "element",
    tagName: "a",
    properties: { className, href, dataPagefindIgnore: true },
    children: [{ type: "text", value: text }],
  };
}

// The hairline that fills the caption line out to the column edge.
function captionRule(): GenericNode {
  return {
    type: "element",
    tagName: "span",
    properties: { className: ["figure-number-line__rule"], ariaHidden: "true" },
    children: [],
  };
}

// The caption line: `KIND NN` self-link, any footnote markers the block
// hosts, the authored caption when the kind has one, then the rule. One
// anatomy for every kind.
function captionLine(
  id: string,
  text: string,
  markers: GenericNode[],
  caption?: GenericNode,
): GenericNode {
  const children: GenericNode[] = [chip(text, `#${id}`, "frame-number"), ...markers];
  if (caption) children.push(caption);
  children.push(captionRule());
  return {
    type: "element",
    tagName: "div",
    properties: { className: ["figure-number-line"] },
    children,
  };
}

/** Detaches `className`'s first match from `parent`'s direct children. */
function takeChild(parent: GenericNode, className: string): GenericNode | undefined {
  const children = parent.children as GenericNode[] | undefined;
  if (!Array.isArray(children)) return undefined;
  const index = children.findIndex(
    (child) =>
      child && typeof child === "object" && isElementLike(child) && classListOf(child).includes(className),
  );
  if (index === -1) return undefined;
  return children.splice(index, 1)[0];
}

/** `04.03.1` -> `04-03-1`, so the id stays a clean CSS-selectable token. */
export function slugifyDerivationId(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

interface Counters {
  kinds: Map<string, number>;
  derivations: number;
  derivationIds: Set<string>;
}

// Keeps every derivation anchor unique within a page — two derivations
// whose authored ids slug the same would otherwise mint the same `id`.
function uniqueId(base: string, used: Set<string>): string {
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  let suffix = 2;
  while (used.has(`${base}-${suffix}`)) suffix++;
  const id = `${base}-${suffix}`;
  used.add(id);
  return id;
}

function nextId(counters: Counters, kind: FigureKind): { id: string; text: string } {
  const count = (counters.kinds.get(kind.prefix) ?? 0) + 1;
  counters.kinds.set(kind.prefix, count);
  const n = ordinal(count);
  return { id: `${kind.prefix}-${n}`, text: `${kind.label} ${n}` };
}

// Derivations already carry an authored kind/id header, so they take an
// anchor rather than a second number.
function decorateDerivation(node: GenericNode, counters: Counters): void {
  const authored =
    node.type === "element"
      ? node.properties?.["dataDerivationId"] ?? node.properties?.["data-derivation-id"]
      : undefined;
  // A wholly non-ASCII authored id (`Δ`) slugs to the empty string, which
  // would leave a bare `derivation-` anchor — the ordinal stands in for it,
  // the same fallback an unauthored derivation takes.
  const slug = typeof authored === "string" ? slugifyDerivationId(authored) : "";
  const id = uniqueId(
    slug.length > 0 ? `derivation-${slug}` : `derivation-${ordinal(++counters.derivations)}`,
    counters.derivationIds,
  );

  setProperty(node, "id", id);
  const header = findByClass(node, "derivation__id");
  if (!header) return;
  retag(header, "a");
  setProperty(header, "href", `#${id}`);
  addClass(header, "figure-number");
}

// Numbers one recognized figure and returns its replacement node.
function decorate(
  node: GenericNode,
  kind: FigureKind,
  counters: Counters,
  markers: GenericNode[],
): GenericNode {
  const { id, text } = nextId(counters, kind);

  if (kind.placement === "wrap") {
    // A bare plate carries the id on the wrapper, so `:target` frames the
    // block and its line together.
    return {
      type: "element",
      tagName: "figure",
      properties: { className: ["figure-block", `figure-block--${kind.prefix}`], id },
      children: [node, captionLine(id, text, markers)],
    };
  }

  setProperty(node, "id", id);

  if (kind.placement === "figure") {
    // The frame's own `<figcaption>` becomes the line's caption run — a
    // figcaption can't legally nest inside the line's wrapper, so it's
    // retagged rather than moved as-is. Its class stays, which is what keeps
    // rehypeTypeset's existing exclusion of that class effective.
    const caption = kind.caption ? takeChild(node, kind.caption) : undefined;
    if (caption) {
      retag(caption, "span");
      addClass(caption, "figure-number-line__caption");
    }
    (node.children ??= []).push(captionLine(id, text, markers, caption));
    return node;
  }

  // The existing number span is promoted to the self-link rather than
  // gaining a second chip beside it, and takes its ordinal from the counter
  // this pass keeps — the emitter has no way to see the other kinds that
  // share the FIG sequence.
  const existing = findByClass(node, "prose-figure__number");
  if (existing) {
    retag(existing, "a");
    setProperty(existing, "href", `#${id}`);
    addClass(existing, "figure-number");
    addClass(existing, "frame-number");
    existing.children = [{ type: "text", value: text }];
  }
  const line = findByClass(node, "prose-figure__caption");
  if (line) {
    addClass(line, "figure-number-line");
    const children = (line.children ??= []);
    children.splice(1, 0, ...markers);
    children.push(captionRule());
  }
  return node;
}

// remark-margin-footnotes leaves a block-hosted marker in a carrier span
// directly after the block it annotates: the caption line the marker rides
// only exists here. Every carrier following `index` is taken, so a block
// that hosts two notes carries both markers.
function takeHostedMarkers(children: unknown[], index: number): GenericNode[] {
  const markers: GenericNode[] = [];
  let at = index + 1;
  for (;;) {
    while (at < children.length && isBlankText(children[at] as GenericNode)) at++;
    const next = children[at] as GenericNode;
    if (!next || typeof next !== "object" || !isElementLike(next)) break;
    if (!classListOf(next).includes(HOST_MARKER)) break;
    markers.push(...((next.children ?? []) as GenericNode[]));
    children.splice(at, 1);
  }
  return markers;
}

// The newlines mdast-util-to-hast leaves between block siblings.
function isBlankText(node: GenericNode): boolean {
  return node?.type === "text" && typeof node.value === "string" && node.value.trim() === "";
}

function walk(parent: GenericNode, counters: Counters): void {
  const children = parent.children;
  if (!Array.isArray(children)) return;

  for (let i = 0; i < children.length; i++) {
    const child = children[i] as GenericNode;
    if (!child || typeof child !== "object" || !isElementLike(child)) continue;

    const classes = classListOf(child);
    if (classes.some((c) => SKIPPED_SUBTREES.has(c))) continue;

    if (classes.includes("derivation")) {
      decorateDerivation(child, counters);
      continue;
    }

    const parentTag = parent.type === "root" ? "root" : (parent.tagName ?? parent.name ?? "");
    const inFlow = FLOW_PARENTS.has(parentTag);
    const kind = KINDS.find(
      (candidate) => classes.includes(candidate.match) && (!candidate.blockOnly || inFlow),
    );
    if (kind) {
      // A matched figure is never descended into: the code pane inside a
      // fiddle is a real `.code-shell`, and it belongs to the fiddle's
      // number rather than claiming a CODE ordinal of its own.
      children[i] = decorate(child, kind, counters, takeHostedMarkers(children, i));
      continue;
    }

    walk(child, counters);
  }
}

// A block the numbering pass never recognized (an unrendered diagram, say)
// mints no caption line for its marker to ride. The marker still stands in
// flow, so the note keeps a return target.
function unwrapStrayCarriers(parent: GenericNode): void {
  const children = parent.children;
  if (!Array.isArray(children)) return;
  for (let i = 0; i < children.length; i++) {
    const child = children[i] as GenericNode;
    if (!child || typeof child !== "object" || !isElementLike(child)) continue;
    if (classListOf(child).includes(HOST_MARKER)) {
      const inner = (child.children ?? []) as unknown[];
      children.splice(i, 1, ...inner);
      i += inner.length - 1;
      continue;
    }
    unwrapStrayCarriers(child);
  }
}

// Numbers every referenceable block on a page with a per-kind ordinal in
// document order, gives each one a stable anchor id, and renders the
// number as a self-link.
//
// Must run LAST in the site's rehypePlugins, after rehypeTypeset: the
// chips are chrome, not prose, and generating them downstream of every
// typographic transform keeps quote-curling and small-caps out of them.
// Counters live inside the per-file transformer, not the plugin's outer
// closure — Astro reuses one processor instance across every page.
export const rehypeNumberedBlocks: Plugin<[], Root> = () => {
  return (tree) => {
    walk(tree as unknown as GenericNode, {
      kinds: new Map(),
      derivations: 0,
      derivationIds: new Set(),
    });
    unwrapStrayCarriers(tree as unknown as GenericNode);
  };
};

export default rehypeNumberedBlocks;
