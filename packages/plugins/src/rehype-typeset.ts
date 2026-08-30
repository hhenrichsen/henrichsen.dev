import type { Root } from "hast";
import type { Plugin } from "unified";
import { classListOf } from "./class-list";

// Typographic transforms adapted from the ideas in Typeset
// (https://github.com/davidmerfield/Typeset, dedicated CC0 — unmaintained
// upstream, ported rather than depended on) and the classic SmartyPants
// quote heuristic. Runs entirely at build time on the compiled hast tree:
// no runtime JS ships for any of this.

export interface RehypeTypesetOptions {
  smartQuotes?: boolean;
  dashesAndEllipsis?: boolean;
  hangingPunctuation?: boolean;
  smallCaps?: boolean;
  mathSymbols?: boolean;
}

const DEFAULTS: Required<RehypeTypesetOptions> = {
  smartQuotes: true,
  dashesAndEllipsis: true,
  hangingPunctuation: true,
  smallCaps: true,
  mathSymbols: true,
};

// Elements whose text content is load-bearing verbatim (code samples,
// terminal transcripts) and must never see a converted quote or dash, plus
// the two foreign-content roots: everything below an `<svg>` or a `<math>`
// is graphics/markup rather than prose, and a small-caps `<span>` spliced
// into either one is not a legal child of it.
const EXCLUDED_TAGS = new Set([
  "code",
  "pre",
  "kbd",
  "samp",
  "script",
  "style",
  "textarea",
  "svg",
  "math",
]);

// Exact class names that opt a subtree out: math/heading furniture that
// must survive byte-identical, plus the wrapper spans this plugin itself
// generates (small-caps, pull-double, pull-single) — excluding them from
// re-entry is what makes the transform idempotent across repeated runs.
const EXCLUDED_EXACT_CLASSES = new Set([
  "katex",
  "math",
  "heading-anchor",
  "small-caps",
  "pull-double",
  "pull-single",
  // A transclusion plate's chrome bands are labels; its body is prose and
  // stays in the pass.
  "transclude__head",
  "transclude__foot",
]);

// Class-name prefixes for the code-shell/fiddle/motion-canvas embed chrome
// emitted by our own remark plugins — those figures must come through
// byte-identical. `derivation__` covers the frame's chrome (an authored
// uppercase id is a label, not small-caps prose) and its cells (raw LaTeX,
// where a fallback quotes source KaTeX couldn't parse).
const EXCLUDED_CLASS_PREFIXES = ["code-shell", "fiddle", "mc-", "terminal", "derivation__"];

interface GenericNode {
  type: string;
  tagName?: string;
  name?: string | null;
  properties?: Record<string, unknown>;
  attributes?: Array<{ type?: string; name?: string; value?: unknown }>;
  children?: unknown[];
  value?: string;
}

interface TextLike {
  type: "text";
  value: string;
}

interface SpanLike {
  type: "element";
  tagName: "span";
  properties: { className: string[] };
  children: TextLike[];
}

function hasIgnoreFlag(node: GenericNode): boolean {
  if (node.type === "element") {
    const props = node.properties ?? {};
    return props["dataTypesetIgnore"] !== undefined || props["data-typeset-ignore"] !== undefined;
  }
  if (node.type === "mdxJsxFlowElement" || node.type === "mdxJsxTextElement") {
    return node.attributes?.some((a) => a.name === "data-typeset-ignore") ?? false;
  }
  return false;
}

// mdxFlowExpression/mdxTextExpression/mdxjsEsm carry raw JS (from `{expr}`
// and `import`/`export` MDX statements), never prose text; comment/doctype
// carry no prose either. These pass through remark-rehype unchanged and
// must never be descended into.
const OPAQUE_NODE_TYPES = new Set([
  "mdxFlowExpression",
  "mdxTextExpression",
  "mdxjsEsm",
  "comment",
  "doctype",
]);

// Opaque nodes that also render nothing, so they contribute no character to
// the prose the reader sees: they must not end a paragraph's first-content
// state or feed the previous-character memory, or a comment sitting in front
// of an opening quote turns it into a closing one. (An mdx expression is
// opaque but does render, so it stays out of this set.)
const NON_RENDERING_NODE_TYPES = new Set(["comment", "doctype"]);

function isSkipped(node: GenericNode): boolean {
  if (OPAQUE_NODE_TYPES.has(node.type)) return true;

  const tagName = node.type === "element" ? node.tagName : node.name ?? undefined;
  if (tagName && EXCLUDED_TAGS.has(tagName)) return true;

  if (hasIgnoreFlag(node)) return true;

  const classes = classListOf(node);
  return classes.some(
    (c) =>
      EXCLUDED_EXACT_CLASSES.has(c) || EXCLUDED_CLASS_PREFIXES.some((p) => c.startsWith(p)),
  );
}

const OPENING_CONTEXT = /[\s([{—–]/;

function isOpeningContext(prev: string | undefined): boolean {
  return prev === undefined || OPENING_CONTEXT.test(prev);
}

// Cross-node last-character memory: passed unchanged through inline
// elements, reset to `{ value: undefined }` at each block boundary. Without
// it, a quote that's the first character of its own text node (e.g. right
// after a link) always saw `prev === undefined` and opened instead of closed.
interface PrevCharBox {
  value: string | undefined;
}

// Closed list of elisions that take a right single quote instead of an
// opening one. Deliberately a list, not a heuristic — matching any
// apostrophe-plus-lowercase run would swallow genuine opening quotes
// ('the cheap seats').
const ELISION = /^(?:tis|twas|em|cause|til|till|round|bout|neath|gainst)\b/i;

function isElision(value: string, apostropheIndex: number): boolean {
  const rest = value.slice(apostropheIndex + 1);
  // 'n' in "rock 'n' roll" — the trailing apostrophe is what distinguishes
  // it from a quote opening on a word that starts with n.
  if (/^n'/.test(rest)) return true;
  return /^\d{2}s\b/.test(rest) || ELISION.test(rest);
}

// Straight double/single quotes to their typographic curly forms. Nested
// quotes fall out for free since the right single quote also serves as a
// closing quote. Digit-adjacent quotes (6'2", 13") deliberately fall
// through to the closing-quote rule rather than true prime marks.
function applySmartQuotes(value: string, priorChar: string | undefined): string {
  let out = "";
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    const prevChar = i === 0 ? priorChar : value[i - 1];
    if (ch === '"') {
      out += isOpeningContext(prevChar) ? "“" : "”";
      continue;
    }
    if (ch === "'") {
      const prev = prevChar;
      const opening = isOpeningContext(prev);
      // A leading elision reads as a right single quote even though it sits
      // in opening context (start of word) — see ELISION.
      if (opening && isElision(value, i)) {
        out += "’";
        continue;
      }
      out += opening ? "‘" : "’";
      continue;
    }
    out += ch;
  }
  return out;
}

// `--`/`---` to en/em dash and `...` to a true ellipsis glyph, then flanks
// every em dash — freshly converted or already typed as — in the prose —
// with hair spaces (U+200A) so it doesn't set flush against its neighbors.
function applyDashesAndEllipsis(value: string): string {
  let out = value.replace(/---/g, "—").replace(/--/g, "–");
  out = out.replace(/\s*—\s*/g, " — ");
  out = out.replace(/\.\.\./g, "…");
  return out;
}

// Multiplication sign between two numerals (2x4 -> 2×4). Scoped tightly to
// digit-x-digit so a hex literal in bare prose (0x1F) reads as a hex
// prefix, not a multiplication.
function applyMathSymbols(value: string): string {
  return value.replace(
    /(\d)(\s?)x(\s?)(?=\d)/g,
    (match, digit: string, s1: string, s2: string, offset: number) => {
      const before = value[offset - 1];
      const isHexPrefix =
        digit === "0" && !s1 && !s2 && (before === undefined || !/[\d.]/.test(before));
      return isHexPrefix ? match : `${digit}${s1}×${s2}`;
    },
  );
}

export interface TypesetTextOptions
  extends Pick<RehypeTypesetOptions, "smartQuotes" | "dashesAndEllipsis" | "mathSymbols"> {
  /**
   * Character the run follows, for the quote heuristic. Omitted means the
   * run starts its own context, so a leading quote opens.
   */
  prior?: string;
}

/**
 * The text-level half of this plugin, for prose that never reaches the hast
 * tree — excerpts and quotes a build pass lifts out of markdown and hands to
 * a client as strings. Small caps and hanging punctuation are element work
 * and stay out; everything else matches what rendered prose gets.
 *
 * Runs that were sliced apart are typeset one after another, each given the
 * previous run's last character as `prior`, so a quote at a seam still
 * reads as opening or closing the way it does in the whole sentence.
 */
export function typesetText(value: string, options: TypesetTextOptions = {}): string {
  const opts = { ...DEFAULTS, ...options };
  let out = value;
  if (opts.dashesAndEllipsis) out = applyDashesAndEllipsis(out);
  if (opts.mathSymbols) out = applyMathSymbols(out);
  if (opts.smartQuotes) out = applySmartQuotes(out, options.prior);
  return out;
}

function hangingClassFor(ch: string): "pull-double" | "pull-single" | undefined {
  if (ch === "“" || ch === '"') return "pull-double";
  if (ch === "‘" || ch === "'") return "pull-single";
  return undefined;
}

function makeSpan(className: string, text: string): SpanLike {
  return {
    type: "element",
    tagName: "span",
    properties: { className: [className] },
    children: [{ type: "text", value: text }],
  };
}

// Runs of 2+ capital letters (HTML, CSS, NASA) wrapped for small-caps
// styling. Word-bounded so a trailing apostrophe (NASA's) or digit run
// isn't swept in.
function splitSmallCaps(text: string): Array<TextLike | SpanLike> {
  const regex = /\b[A-Z]{2,}\b/g;
  const out: Array<TextLike | SpanLike> = [];
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text))) {
    if (match.index > last) out.push({ type: "text", value: text.slice(last, match.index) });
    out.push(makeSpan("small-caps", match[0]));
    last = match.index + match[0].length;
  }
  if (last < text.length || out.length === 0) out.push({ type: "text", value: text.slice(last) });
  return out;
}

interface FirstBox {
  value: boolean;
}

// Block-level containers reset PrevCharBox — a quote opening a fresh
// paragraph, list item, table cell, or attribution footer has no prior
// character, regardless of what preceded the container itself in the tree.
const BLOCK_TAGS = new Set([
  "p",
  "li",
  "blockquote",
  "footer",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "td",
  "th",
  "dd",
  "dt",
  "figcaption",
  "caption",
  "summary",
  "div",
]);

function isBlockElement(node: GenericNode): boolean {
  return node.type === "element" && !!node.tagName && BLOCK_TAGS.has(node.tagName);
}

// Best-effort last rendered character of a subtree this plugin is skipping,
// so the following text node doesn't wrongly see "start of context" and
// treat its first quote as opening.
function lastTextChar(node: GenericNode): string | undefined {
  if (node.type === "text" && typeof node.value === "string" && node.value.length > 0) {
    return node.value[node.value.length - 1];
  }
  const children = node.children;
  if (!Array.isArray(children)) return undefined;
  for (let i = children.length - 1; i >= 0; i--) {
    const child = children[i] as GenericNode | undefined;
    if (!child || typeof child !== "object") continue;
    const found = lastTextChar(child);
    if (found !== undefined) return found;
  }
  return undefined;
}

function processTextNode(
  rawValue: string,
  first: FirstBox | null,
  prevChar: PrevCharBox,
  opts: Required<RehypeTypesetOptions>,
): Array<TextLike | SpanLike> {
  let value = rawValue;
  if (opts.dashesAndEllipsis) value = applyDashesAndEllipsis(value);
  if (opts.mathSymbols) value = applyMathSymbols(value);
  if (opts.smartQuotes) value = applySmartQuotes(value, prevChar.value);

  const nodes: Array<TextLike | SpanLike> = [];
  let remaining = value;

  if (opts.hangingPunctuation && first?.value && remaining.length > 0) {
    const pullClass = hangingClassFor(remaining[0]);
    if (pullClass) {
      nodes.push(makeSpan(pullClass, remaining[0]));
      remaining = remaining.slice(1);
    }
  }

  if (first && /\S/.test(value)) first.value = false;
  if (value.length > 0) prevChar.value = value[value.length - 1];

  if (opts.smallCaps) {
    nodes.push(...splitSmallCaps(remaining));
  } else {
    nodes.push({ type: "text", value: remaining });
  }

  return nodes;
}

// Depth-first, splicing text nodes in place. `first` is null outside any
// paragraph, and a fresh { value: true } box whenever a `<p>` is entered —
// it threads through nested inline elements unchanged so a paragraph that
// opens with *"a quote"* still gets the hanging treatment.
function processChildren(
  node: GenericNode,
  first: FirstBox | null,
  prevChar: PrevCharBox,
  opts: Required<RehypeTypesetOptions>,
): void {
  const children = node.children;
  if (!Array.isArray(children)) return;

  let i = 0;
  while (i < children.length) {
    const child = children[i] as GenericNode | undefined;
    if (!child || typeof child !== "object") {
      i++;
      continue;
    }

    if (NON_RENDERING_NODE_TYPES.has(child.type)) {
      i++;
      continue;
    }

    if (isSkipped(child)) {
      if (first) first.value = false;
      prevChar.value = lastTextChar(child) ?? "x";
      i++;
      continue;
    }

    if (child.type === "text" && typeof child.value === "string") {
      const replacement = processTextNode(child.value, first, prevChar, opts);
      children.splice(i, 1, ...replacement);
      i += replacement.length;
      continue;
    }

    const isParagraph = child.type === "element" && child.tagName === "p";
    const childFirst = isParagraph ? { value: true } : first;
    const childPrevChar: PrevCharBox = isBlockElement(child) ? { value: undefined } : prevChar;
    processChildren(child, childFirst, childPrevChar, opts);
    i++;
  }
}

export const rehypeTypeset: Plugin<[RehypeTypesetOptions?], Root> = (options = {}) => {
  const opts: Required<RehypeTypesetOptions> = { ...DEFAULTS, ...options };
  return (tree) => {
    processChildren(tree as unknown as GenericNode, null, { value: undefined }, opts);
  };
};
