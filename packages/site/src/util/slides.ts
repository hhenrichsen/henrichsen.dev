/**
 * Reveal-style slide markers, read off a lecture's already-rendered HTML.
 *
 * The deck and the notes page are the same bytes: the slides route renders
 * the entry through the site's one pipeline and this module cuts the result
 * at the marker comments. Nothing here re-parses markdown, so posters,
 * diagrams, figure numbers and ids are whatever the notes page got.
 */

import { SURFACES, stripSurfaces } from "@henrichsen.dev/plugins/surfaces";

/** Cut points: a new track, a new vertical, or the start of speaker notes. */
const SEGMENT_MARKER = /<!--\s*(slide|vslide|notes)\s*-->/g;

/** `<!-- .slide: class="…" -->` — classes for the slide the comment opens. */
const SLIDE_ANNOTATION = /<!--\s*\.slide:\s*class="([^"]*)"\s*-->/g;

/** Marker test for a source body, before anything is rendered. */
const SOURCE_MARKER = /^[ \t]*<!--\s*v?slide\s*-->[ \t]*$/m;

/** Classes the deck understands; anything else is dropped silently. */
const KNOWN_ELEMENT_CLASSES = new Set([
  "fragment",
  "fade-in-then-semi-out",
  "title",
  "attribution",
  "hidden",
]);

/** Classes a `<!-- .slide: … -->` annotation may set. */
const KNOWN_SLIDE_CLASSES = new Set(["text-heavy", "multitable"]);

const VOID_ELEMENTS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

const RAW_TEXT_ELEMENTS = new Set(["script", "style"]);

/** One heading as the deck reads it, for the chip and the divider rows. */
export interface DeckHeading {
  depth: number;
  text: string;
  id: string;
}

export type SlideKind = "title" | "divider" | "heading" | "bleed" | "content";

/** The eyebrow a slide made of one motion-canvas figure carries. */
export interface SlideAnimation {
  /** The scene's own title, or its caption when it has none. */
  label: string;
  /** `3 slides` for a beginSlide scene, `auto` or `manual` otherwise. */
  mode: string;
  /** beginSlide waits, from the poster manifest. */
  steps: number;
}

export interface Slide {
  /** Rendered HTML the slide shows. */
  html: string;
  /** Rendered speaker notes, empty when the slide has none. */
  notes: string;
  /** Classes from `<!-- .slide: class="…" -->`. */
  classes: string[];
  /** 1-based horizontal track. */
  track: number;
  /** 1-based position within the track. */
  index: number;
  /** 1-based position in the deck. */
  ordinal: number;
  /** Deep-link fragment: `3` alone in its track, `3.2` inside a stack. */
  id: string;
  /** The slide's own leading heading, when it opens with one. */
  heading: DeckHeading | null;
  /** Enclosing headings, outermost first, at most two deep. */
  context: DeckHeading[];
  kind: SlideKind;
  /** Set when the slide is one motion-canvas figure and nothing else. */
  animation: SlideAnimation | null;
}

export interface DeckTrack {
  /** 1-based track number. */
  number: number;
  slides: Slide[];
}

export interface Deck {
  tracks: DeckTrack[];
  /** Slides in the whole deck. */
  total: number;
}

/** True when an entry's source body carries Reveal slide markers. */
export function hasSlideMarkers(body: string): boolean {
  return SOURCE_MARKER.test(body);
}

/** End index of the tag opening at `from`, respecting quoted attributes. */
function tagEnd(html: string, from: number): number {
  let quote: string | null = null;
  for (let i = from; i < html.length; i++) {
    const char = html[i];
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === ">") return i;
  }
  return html.length - 1;
}

interface OpenTag {
  name: string;
  /** Index of the tag's `<`. */
  start: number;
  /** Index of the tag's `>`. */
  end: number;
}

interface ClassEdit {
  tag: OpenTag;
  classes: string[];
}

/** Writes `classes` into an opening tag, merging with a `class` it already has. */
function withClasses(tag: string, classes: string[]): string {
  const existing = /\sclass="([^"]*)"/.exec(tag);
  if (existing) {
    const merged = [...new Set([...existing[1].split(/\s+/).filter(Boolean), ...classes])];
    return tag.replace(existing[0], ` class="${merged.join(" ")}"`);
  }
  const nameEnd = /^<[a-zA-Z][^\s/>]*/.exec(tag)?.[0].length ?? 1;
  return `${tag.slice(0, nameEnd)} class="${classes.join(" ")}"${tag.slice(nameEnd)}`;
}

/**
 * Moves `<!-- .element: class="…" -->` onto the element it annotates and
 * drops the comment. The target is the preceding sibling when the comment
 * follows one directly, and the enclosing element otherwise — Reveal's rule,
 * which is what the notes were written against.
 */
export function applyElementAnnotations(html: string): string {
  const stack: OpenTag[] = [];
  const edits: ClassEdit[] = [];
  const cuts: [number, number][] = [];
  let closedSibling: OpenTag | null = null;
  let closedEnd = -1;
  let i = 0;

  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt === -1) break;

    if (html.startsWith("<!--", lt)) {
      const close = html.indexOf("-->", lt);
      const end = close === -1 ? html.length : close + 3;
      const annotation = /^<!--\s*\.element:\s*class="([^"]*)"\s*-->$/.exec(html.slice(lt, end));
      if (annotation) {
        const classes = annotation[1]
          .split(/\s+/)
          .filter((name) => KNOWN_ELEMENT_CLASSES.has(name));
        const adjacent =
          closedSibling && closedEnd < lt && html.slice(closedEnd + 1, lt).trim() === "";
        const target = adjacent ? closedSibling : (stack[stack.length - 1] ?? null);
        if (target && classes.length > 0) edits.push({ tag: target, classes });
        cuts.push([lt, end]);
      }
      i = end;
      continue;
    }

    if (html.startsWith("<!", lt) || html.startsWith("<?", lt)) {
      i = tagEnd(html, lt) + 1;
      continue;
    }

    const closing = html[lt + 1] === "/";
    const name = /^[a-zA-Z][^\s/>]*/.exec(html.slice(lt + (closing ? 2 : 1)))?.[0];
    if (!name) {
      i = lt + 1;
      continue;
    }
    const end = tagEnd(html, lt);
    const lower = name.toLowerCase();

    if (closing) {
      const depth = stack.findLastIndex((open) => open.name === lower);
      if (depth !== -1) {
        closedSibling = stack[depth];
        closedEnd = end;
        stack.length = depth;
      }
      i = end + 1;
      continue;
    }

    if (VOID_ELEMENTS.has(lower) || html[end - 1] === "/") {
      closedSibling = { name: lower, start: lt, end };
      closedEnd = end;
      i = end + 1;
      continue;
    }

    if (RAW_TEXT_ELEMENTS.has(lower)) {
      const raw = html.toLowerCase().indexOf(`</${lower}`, end);
      const rawEnd = raw === -1 ? html.length : tagEnd(html, raw) + 1;
      closedSibling = { name: lower, start: lt, end };
      closedEnd = rawEnd - 1;
      i = rawEnd;
      continue;
    }

    stack.push({ name: lower, start: lt, end });
    closedSibling = null;
    closedEnd = -1;
    i = end + 1;
  }

  // One replacement per opening tag: two annotations on the same element
  // would otherwise splice the same range twice, off coordinates the first
  // splice has already moved.
  const merged = new Map<OpenTag, string[]>();
  for (const edit of edits) {
    merged.set(edit.tag, [...new Set([...(merged.get(edit.tag) ?? []), ...edit.classes])]);
  }

  const patches = [
    ...[...merged].map(([tag, classes]) => ({
      from: tag.start,
      to: tag.end + 1,
      text: withClasses(html.slice(tag.start, tag.end + 1), classes),
    })),
    ...cuts.map(([from, to]) => ({ from, to, text: "" })),
  ].sort((a, b) => b.from - a.from);

  let out = html;
  for (const patch of patches) out = out.slice(0, patch.from) + patch.text + out.slice(patch.to);
  return out;
}

/** Strips tags and collapses whitespace — heading text for the chip and rows. */
function textOf(html: string): string {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

const HEADING = /<h([1-6])\b([^>]*)>([\s\S]*?)<\/h\1>/i;

/** The slide's leading heading, when its content opens with one. */
function leadingHeading(html: string): { heading: DeckHeading; rest: string } | null {
  const match = HEADING.exec(html);
  if (!match || html.slice(0, match.index).trim() !== "") return null;
  const inner = match[3];
  const label = /<span[^>]*class="[^"]*\bheading-text\b[^"]*"[^>]*>([\s\S]*?)<\/span>/i.exec(inner);
  return {
    heading: {
      depth: Number(match[1]),
      text: textOf(label ? label[1] : inner),
      id: /\bid="([^"]*)"/.exec(match[2])?.[1] ?? "",
    },
    rest: html.slice(0, match.index) + html.slice(match.index + match[0].length),
  };
}

/** A slide carrying one embed and nothing else fills the stage edge to edge. */
const BLEED_ONLY =
  /^(?:<(?:figure|div)\b[^>]*class="[^"]*\b(?:mc-figure|mc-static-figure|fiddle-figure|prose-figure|prose-diagram)\b[^"]*"[\s\S]*<\/(?:figure|div)>)$/;

const MC_FIGURE_OPEN = /^<figure\b[^>]*\bclass="[^"]*\bmc-figure\b[^"]*"[^>]*>/;

function attribute(tag: string, name: string): string | null {
  return new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? null;
}

/** Reads the eyebrow off a bleed slide's motion-canvas figure. */
function animationOf(html: string): SlideAnimation | null {
  const open = MC_FIGURE_OPEN.exec(html);
  if (!open) return null;
  const tag = open[0];
  const steps = Number(attribute(tag, "data-mc-steps") ?? 0);
  const mode =
    steps > 0
      ? `${steps} slide${steps === 1 ? "" : "s"}`
      : attribute(tag, "data-autoplay")
        ? "auto"
        : "manual";
  return {
    label: textOf(attribute(tag, "data-title") ?? attribute(tag, "data-caption") ?? "scene"),
    mode,
    steps,
  };
}

interface RawSlide {
  html: string;
  notes: string;
  startsTrack: boolean;
}

/** Cuts rendered HTML into raw slides at the marker comments. */
function cut(html: string): RawSlide[] {
  const slides: RawSlide[] = [];
  let current: RawSlide = { html: "", notes: "", startsTrack: true };
  let inNotes = false;
  let last = 0;

  const push = (text: string) => {
    if (inNotes) current.notes += text;
    else current.html += text;
  };

  SEGMENT_MARKER.lastIndex = 0;
  for (let match = SEGMENT_MARKER.exec(html); match; match = SEGMENT_MARKER.exec(html)) {
    push(html.slice(last, match.index));
    last = match.index + match[0].length;
    if (match[1] === "notes") {
      inNotes = true;
      continue;
    }
    slides.push(current);
    current = { html: "", notes: "", startsTrack: match[1] === "slide" };
    inNotes = false;
  }
  push(html.slice(last));
  slides.push(current);

  return slides;
}

/**
 * Builds the deck from a lecture's rendered HTML. Empty slides — two markers
 * with nothing between them — are dropped, so the numbering the rail shows
 * counts only slides a reader sees. A dropped slide still hands on the track
 * boundary it opened, which the next slide a reader does see then takes.
 */
export function buildDeck(html: string): Deck {
  const tracks: DeckTrack[] = [];
  let ordinal = 0;
  let startsTrack = false;
  const context: DeckHeading[] = [];

  for (const raw of cut(stripSurfaces(html, SURFACES.presentation))) {
    let body = raw.html;
    const classes: string[] = [];
    SLIDE_ANNOTATION.lastIndex = 0;
    body = body.replace(SLIDE_ANNOTATION, (_, list: string) => {
      for (const name of list.split(/\s+/)) {
        if (KNOWN_SLIDE_CLASSES.has(name)) classes.push(name);
      }
      return "";
    });
    body = applyElementAnnotations(body).trim();
    const notes = applyElementAnnotations(raw.notes).trim();
    startsTrack ||= raw.startsTrack;
    if (body === "") continue;

    if (startsTrack || tracks.length === 0) {
      tracks.push({ number: tracks.length + 1, slides: [] });
    }
    startsTrack = false;
    const track = tracks[tracks.length - 1];
    const found = leadingHeading(body);
    const heading = found?.heading ?? null;

    if (heading) {
      while (context.length > 0 && context[context.length - 1].depth >= heading.depth) {
        context.pop();
      }
    }

    ordinal += 1;
    const slide: Slide = {
      html: body,
      notes,
      classes,
      track: track.number,
      index: track.slides.length + 1,
      ordinal,
      id: "",
      heading,
      // The chip keeps one level of parent context, so an H4 slide reads
      // under its H2 and H3 rather than the whole spine. The lecture's own
      // H1 is the deck, not a section, and the rail already names it.
      context: context.filter((entry) => entry.depth >= 2).slice(-2),
      kind: "content",
      animation: null,
    };
    const headingOnly = found !== null && found.rest.trim() === "";
    if (ordinal === 1 && /<h1\b/i.test(body)) slide.kind = "title";
    else if (slide.index === 1 && headingOnly) slide.kind = "divider";
    else if (headingOnly) slide.kind = "heading";
    else if (BLEED_ONLY.test(body)) {
      slide.kind = "bleed";
      slide.animation = animationOf(body);
    }
    track.slides.push(slide);

    if (heading) context.push(heading);
  }

  for (const track of tracks) {
    for (const slide of track.slides) {
      slide.id = track.slides.length > 1 ? `${track.number}.${slide.index}` : `${track.number}`;
    }
  }

  return { tracks, total: ordinal };
}

/** Rail numerator: `5.3` inside a stack, the track number alone otherwise. */
export function slidePosition(slide: Slide, track: DeckTrack): string {
  return track.slides.length > 1 ? `${slide.track}.${slide.index}` : String(slide.track);
}

/** Rail denominator, in the numerator's own shape: tracks, then the open track's depth. */
export function slideTotal(deck: Deck, track: DeckTrack): string {
  return track.slides.length > 1
    ? `${deck.tracks.length}.${track.slides.length}`
    : String(deck.tracks.length);
}

/**
 * The verticals a divider announces: titled direct children of the track.
 * Untitled slides carry no row, and a heading nested under another vertical's
 * heading belongs to that vertical, not to the divider.
 */
export function subsectionsOf(track: DeckTrack): Slide[] {
  const titled = track.slides
    .slice(1)
    .filter((slide): slide is Slide & { heading: DeckHeading } => slide.heading !== null);
  if (titled.length === 0) return [];
  const direct = Math.min(...titled.map((slide) => slide.heading.depth));
  return titled.filter((slide) => slide.heading.depth === direct);
}
