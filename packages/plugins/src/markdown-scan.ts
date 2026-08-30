import { blankCode, headingSlug, plainifyInline } from "./wikilink";

// Structural scanners over authored markdown, for build passes that need to
// describe an entry without compiling it: what sections it has, what each
// one holds, and what it quotes from elsewhere. Pure string work on the same
// source the remark pipeline parses, so both sides read one grammar.

const HEADING_LINE = /^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/gm;
const FENCE_BLOCK = /^([ \t]*)(```|~~~)[^\n]*\n[\s\S]*?^[ \t]*\2[^\n]*$/gm;
const DIRECTIVE_BLOCK = /^:::+([A-Za-z][\w-]*)[^\n]*\n[\s\S]*?^:::+[ \t]*$/gm;
const EMBED_LINE = /^[ \t]*!\[\[[^\]\n]+\]\][ \t]*$/gm;
const IMAGE_LINE = /^[ \t]*!\[[^\]]*\]\([^)]*\)[ \t]*$/;
const HTML_COMMENT = /<!--[\s\S]*?-->/g;

/** One slice of an entry, as its heading divides it. */
export interface MarkdownSection {
  /** Heading depth. 0 for the lead, everything above the first heading. */
  depth: number;
  /** Heading text as authored. Empty for the lead. */
  text: string;
  /** Fragment id the heading gets, matching what a `#heading` link targets. */
  slug: string;
  /** Prose under the heading, to the next heading of the same or lower depth. */
  body: string;
}

/**
 * Every section of `markdown`, lead first. A section runs to the next
 * heading of the same or shallower depth, so a nested subsection reads as
 * part of its parent. Headings inside a code fence are code.
 *
 * Two headings that slug the same keep the first, matching what a link to
 * that fragment lands on.
 */
export function scanSections(markdown: string): MarkdownSection[] {
  const scanned = blankCode(markdown);
  const heads: Array<{ depth: number; text: string; start: number; bodyStart: number }> = [];
  for (const match of scanned.matchAll(HEADING_LINE)) {
    heads.push({
      depth: match[1].length,
      text: match[2],
      start: match.index,
      bodyStart: match.index + match[0].length,
    });
  }

  const lead = markdown.slice(0, heads[0]?.start ?? markdown.length).trim();
  const sections: MarkdownSection[] = [{ depth: 0, text: "", slug: "", body: lead }];

  const seen = new Set<string>();
  for (let i = 0; i < heads.length; i++) {
    const head = heads[i];
    const next = heads.slice(i + 1).find((other) => other.depth <= head.depth);
    const slug = headingSlug(head.text);
    if (seen.has(slug)) continue;
    seen.add(slug);
    sections.push({
      depth: head.depth,
      text: plainifyInline(head.text),
      slug,
      body: markdown.slice(head.bodyStart, next?.start ?? markdown.length).trim(),
    });
  }
  return sections;
}

/** What a section is made of, in the units a reader can see on the page. */
export interface BlockCounts {
  paragraphs: number;
  codeFrames: number;
  /** Transclusions: `:::transclude` blocks and `![[…]]` embeds. */
  plates: number;
  derivations: number;
  /** Every other container directive — asides, admonitions, step lists. */
  notes: number;
  lists: number;
  tables: number;
  figures: number;
}

function countMatches(markdown: string, pattern: RegExp): number {
  return [...markdown.matchAll(pattern)].length;
}

/** Counts of the blocks `markdown` renders as. */
export function countBlocks(markdown: string): BlockCounts {
  const counts: BlockCounts = {
    paragraphs: 0,
    codeFrames: countMatches(markdown, FENCE_BLOCK),
    plates: countMatches(markdown, EMBED_LINE),
    derivations: 0,
    notes: 0,
    lists: 0,
    tables: 0,
    figures: 0,
  };

  for (const [, name] of markdown.matchAll(DIRECTIVE_BLOCK)) {
    if (name === "transclude") counts.plates++;
    else if (name === "derivation") counts.derivations++;
    else counts.notes++;
  }

  const prose = markdown
    .replace(FENCE_BLOCK, "")
    .replace(DIRECTIVE_BLOCK, "")
    .replace(EMBED_LINE, "")
    .replace(HTML_COMMENT, "");

  for (const block of prose.split(/\n[ \t]*\n/)) {
    const trimmed = block.trim();
    if (trimmed.length === 0) continue;
    if (/^#{1,6}[ \t]/.test(trimmed)) continue;
    if (trimmed.startsWith("<")) continue;
    if (IMAGE_LINE.test(trimmed)) counts.figures++;
    else if (/^\|/m.test(trimmed)) counts.tables++;
    else if (/^([-*+]|\d+\.)[ \t]/.test(trimmed)) counts.lists++;
    else counts.paragraphs++;
  }
  return counts;
}

const COUNT_NOUNS: Array<[keyof BlockCounts, string]> = [
  ["paragraphs", "PARAGRAPH"],
  ["codeFrames", "CODE FRAME"],
  ["plates", "PLATE"],
  ["derivations", "DERIVATION"],
  ["notes", "NOTE"],
  ["figures", "FIGURE"],
  ["lists", "LIST"],
  ["tables", "TABLE"],
];

/**
 * A section's contents as the hover card's meta line reads them:
 * `H2 · 3 PARAGRAPHS · 1 CODE FRAME`. Only what the section actually holds
 * gets a term, so the line names the shape of that section rather than
 * reciting zeroes.
 */
export function describeSection(depth: number, counts: BlockCounts): string {
  const parts = COUNT_NOUNS.filter(([key]) => counts[key] > 0).map(
    ([key, noun]) => `${counts[key]} ${noun}${counts[key] === 1 ? "" : "S"}`,
  );
  return [`H${depth}`, ...parts].join(" · ");
}

/** One `:::transclude` directive, as authored. */
export interface TransclusionRef {
  attributes: Record<string, string>;
  /** The directive's body, still markdown. */
  body: string;
}

const ATTRIBUTE = /([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s}]+))/g;

function parseAttributes(source: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  for (const match of source.matchAll(ATTRIBUTE)) {
    attributes[match[1]] = match[2] ?? match[3] ?? match[4] ?? "";
  }
  return attributes;
}

/**
 * Every `:::transclude{…}` block in `markdown`. remark-transclude renders
 * these from the parsed tree; this reads the same grammar off the source so
 * a build pass can collect what the whole corpus quotes without compiling
 * every page first — which would make the result depend on page order.
 */
export function scanTransclusions(markdown: string, name = "transclude"): TransclusionRef[] {
  const pattern = new RegExp(
    `^:::${name}\\{([^}]*)\\}[ \\t]*\\r?\\n([\\s\\S]*?)^:::[ \\t]*$`,
    "gm",
  );
  return [...markdown.matchAll(pattern)].map((match) => ({
    attributes: parseAttributes(match[1]),
    body: match[2],
  }));
}

/** One http(s) URL as an entry's prose links to it. */
export interface ExternalLinkRef {
  url: string;
  /** The link's own text, empty for an autolink. */
  text: string;
}

const MARKDOWN_LINK = /(!?)\[([^\]\n]*)\]\(\s*<?(https?:\/\/[^)\s>]+)>?[^)]*\)/g;
const AUTOLINK = /<(https?:\/\/[^>\s]+)>/g;

/**
 * Every external URL `markdown` links to, in source order. An image is a
 * source, not a destination, so `![alt](url)` is skipped; a URL inside a code
 * fence is code.
 */
export function scanExternalLinks(markdown: string): ExternalLinkRef[] {
  const scanned = blankCode(markdown);
  const refs: ExternalLinkRef[] = [];
  for (const [, bang, text, url] of scanned.matchAll(MARKDOWN_LINK)) {
    if (bang === "!") continue;
    refs.push({ url, text: plainifyInline(text) });
  }
  for (const [, url] of scanned.matchAll(AUTOLINK)) {
    refs.push({ url, text: "" });
  }
  return refs;
}

const LIST_MARKER = /^[ \t]*(?:[-*+]|\d+\.)[ \t]+/gm;
const BLOCKQUOTE_MARKER = /^[ \t]*>[ \t]?/gm;
const HEADING_MARKER = /^[ \t]*#{1,6}[ \t]+/gm;
const HTML_TAG = /<\/?[A-Za-z][^>]*>/g;
const IMAGE = /!\[[^\]]*\]\([^)]*\)/g;

/**
 * `markdown` reduced to the prose a reader would see, cut to `maxChars` at a
 * word boundary with an ellipsis. Code, plates, and figures are dropped
 * whole: an excerpt is the sentence the section opens with, not a summary of
 * its furniture.
 */
export function plainExcerpt(markdown: string, maxChars: number): string {
  const text = plainifyInline(
    markdown
      .replace(FENCE_BLOCK, "")
      .replace(DIRECTIVE_BLOCK, "")
      .replace(EMBED_LINE, "")
      .replace(HTML_COMMENT, "")
      .replace(IMAGE, "")
      .replace(HEADING_MARKER, "")
      .replace(BLOCKQUOTE_MARKER, "")
      .replace(LIST_MARKER, "")
      .replace(HTML_TAG, ""),
  );

  if (text.length <= maxChars) return text;
  const cut = text.slice(0, maxChars);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut).replace(/[\s,;:.!?—–-]+$/, "")}…`;
}
