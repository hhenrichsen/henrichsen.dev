import GithubSlugger from "github-slugger";

// Parsing primitives for the garden's `[[wikilink]]` grammar, shared by the
// remark plugins that render links and plates and by the site pass that
// builds the link graph. Pure string work — no unified, no filesystem — so
// both sides read one authoring grammar.

/** One `[[…]]` or `![[…]]` occurrence, with offsets into the scanned text. */
export interface WikilinkRef {
  /** The whole match, brackets and any leading `!` included. */
  raw: string;
  slug: string;
  /** Heading text as authored, without the `#`. */
  heading?: string;
  /** Text after `|`. */
  alias?: string;
  /** True for the `![[…]]` embed form. */
  embed: boolean;
  start: number;
  end: number;
}

const WIKILINK = /(!?)\[\[([^\]\n]+)\]\]/g;

function splitOnce(value: string, separator: string): [string, string | undefined] {
  const at = value.indexOf(separator);
  if (at === -1) return [value, undefined];
  return [value.slice(0, at), value.slice(at + separator.length)];
}

/** Every wikilink in `text`, in source order. */
export function scanWikilinks(text: string): WikilinkRef[] {
  const refs: WikilinkRef[] = [];
  for (const match of text.matchAll(WIKILINK)) {
    const [raw, bang, inner] = match;
    const start = match.index;
    const [target, aliasPart] = splitOnce(inner, "|");
    const [slugPart, headingPart] = splitOnce(target, "#");
    const slug = slugPart.trim();
    if (slug.length === 0) continue;
    const heading = headingPart?.trim();
    const alias = aliasPart?.trim();
    refs.push({
      raw,
      slug,
      heading: heading && heading.length > 0 ? heading : undefined,
      alias: alias && alias.length > 0 ? alias : undefined,
      embed: bang === "!",
      start,
      end: start + raw.length,
    });
  }
  return refs;
}

/**
 * Fragment id for a heading's text. github-slugger is the same package
 * rehype-slug runs, so `[[post#Some Heading]]` lands on the id rehype-slug
 * minted for that heading rather than on a near-miss of it.
 */
export function headingSlug(text: string): string {
  return new GithubSlugger().slug(text);
}

// Obsidian writes attachment embeds in the same brackets (`![[Pasted image
// 20240902.png]]`). Those name a file, never a content entry, so the garden
// grammar leaves them exactly as authored.
const ASSET_EXTENSION =
  /\.(png|jpe?g|gif|svg|webp|avif|bmp|ico|pdf|mp4|webm|mov|mp3|wav|ogg|zip)$/i;

/** True when a slug names an attachment rather than an entry. */
export function isAssetRef(ref: Pick<WikilinkRef, "slug">): boolean {
  return ASSET_EXTENSION.test(ref.slug);
}

/** Display text a link falls back to when the author supplied no alias. */
export function wikilinkLabel(ref: WikilinkRef, title?: string): string {
  if (ref.alias) return ref.alias;
  if (ref.heading) return `§ ${ref.heading}`;
  return title ?? ref.slug;
}

/**
 * Blanks fenced blocks and inline code spans, keeping every other byte at
 * its original offset. A `[[…]]` inside a code sample is a code sample.
 */
export function blankCode(markdown: string): string {
  const blanked = (run: string) => run.replace(/[^\n]/g, " ");
  return markdown
    .replace(/^([ \t]*)(```|~~~)[^\n]*\n[\s\S]*?^[ \t]*\2[^\n]*$/gm, blanked)
    .replace(/(`+)(?:[^`]|(?!\1)`)*\1/g, blanked);
}

/** A sentence sliced around one link, ready to quote. */
export interface SentenceQuote {
  before: string;
  link: string;
  after: string;
}

const PARAGRAPH_BREAK = /\n[ \t]*\n/;
// A terminator, any closing punctuation riding on it, then whitespace.
const SENTENCE_END = /[.!?][")'\]”’]*(?=\s)/g;

/** Markdown inline syntax removed, whitespace collapsed. */
export function plainifyInline(value: string): string {
  return value
    .replace(/!?\[\[([^\]\n]+)\]\]/g, (_, inner: string) => {
      const [target, alias] = splitOnce(inner, "|");
      if (alias) return alias.trim();
      const [slug, heading] = splitOnce(target, "#");
      return heading ? `§ ${heading.trim()}` : slug.trim();
    })
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_]{1,3}(?=\S)([\s\S]*?\S)[*_]{1,3}/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The sentence containing the link at `[start, end)`, as three runs so the
 * caller can highlight the link inside its own quote.
 *
 * The boundary rule is deliberately shallow: the sentence runs from the
 * previous terminator-plus-space to the next one, clamped to the enclosing
 * paragraph. An abbreviation mid-sentence cuts the quote short, which reads
 * as a tighter quote rather than as a defect.
 */
export function extractSentence(
  text: string,
  ref: Pick<WikilinkRef, "start" | "end">,
  label: string,
): SentenceQuote {
  let paragraphStart = 0;
  let paragraphEnd = text.length;
  for (const match of text.matchAll(new RegExp(PARAGRAPH_BREAK, "g"))) {
    const breakEnd = match.index + match[0].length;
    if (breakEnd <= ref.start) paragraphStart = breakEnd;
    else if (match.index >= ref.end) {
      paragraphEnd = match.index;
      break;
    }
  }

  const paragraph = text.slice(paragraphStart, paragraphEnd);
  const linkStart = ref.start - paragraphStart;
  const linkEnd = ref.end - paragraphStart;

  let sentenceStart = 0;
  let sentenceEnd = paragraph.length;
  for (const match of paragraph.matchAll(SENTENCE_END)) {
    const boundary = match.index + match[0].length;
    if (boundary <= linkStart) sentenceStart = boundary;
    else if (match.index >= linkEnd) {
      sentenceEnd = boundary;
      break;
    }
  }

  return {
    before: plainifyInline(paragraph.slice(sentenceStart, linkStart)),
    link: label,
    after: plainifyInline(paragraph.slice(linkEnd, sentenceEnd)),
  };
}
