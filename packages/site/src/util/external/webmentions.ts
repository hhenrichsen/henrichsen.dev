import { typesetText } from "@henrichsen.dev/plugins/rehype";
import { formatDotDate } from "../formatDate";

// Normalizes webmention.io's JF2 feed into the rows the "From around the web"
// section renders. Remote input is untrusted and its shape is not ours to
// control, so every field is read defensively: an entry this cannot read is
// dropped with a warning, never a throw, and its text reaches the page as
// plain text only.

/** Longest a mention's quote runs before it is cut at a word boundary. */
export const MENTION_CHARS = 280;

/** One mention, in the form the plate renders it. */
export interface Mention {
  /** The page the mention was written on. */
  source: string;
  /** `XEIASO.NET`, or `HACHYDERM.IO/@LAINE` when the source names a handle. */
  label: string;
  /** Palette variable the plate's dot and label take. */
  color: string;
  /** `yyyy.mm.dd`. */
  date: string;
  /** `MENTION`, `REPLY`, or `VIA BRIDGY · MASTODON`. */
  kind: string;
  /** The remote comment: plain text, typeset, capped at MENTION_CHARS. */
  text: string;
}

/** Mentions keyed by the site-relative path they point at. */
export type MentionTargets = Record<string, Mention[]>;

export interface MentionFile {
  version: 1;
  /** The command that rewrites this file, so the file says how to refresh itself. */
  refresh: string;
  /** ISO instant the fetch stage last wrote this file. */
  generated: string;
  targets: MentionTargets;
}

/**
 * Palette variables a source's dot cycles through, so a page of mentions
 * reads as a set. The backlink rows' collection palette without peach, which
 * both sections' headers already own.
 */
const DOT_COLORS = ["green", "mauve", "blue", "sky"];

const KIND_LABELS: Record<string, string> = {
  "in-reply-to": "REPLY",
  "like-of": "LIKE",
  "repost-of": "REPOST",
  "bookmark-of": "BOOKMARK",
  "mention-of": "MENTION",
};

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function decodeEntities(value: string): string {
  return value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, body: string) => {
    if (body.startsWith("#")) {
      const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : Number(body.slice(1));
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[body.toLowerCase()] ?? whole;
  });
}

/** Remote markup reduced to the text a reader would see. */
export function stripMarkup(value: string): string {
  return decodeEntities(
    value
      .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?>|<\/p>|<\/div>/gi, " ")
      .replace(/<[^>]*>/g, ""),
  )
    .replace(/\s+/g, " ")
    .trim();
}

function capped(value: string): string {
  if (value.length <= MENTION_CHARS) return value;
  const cut = value.slice(0, MENTION_CHARS);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut).replace(/[\s,;:.!?—–-]+$/, "")}…`;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function url(value: unknown): URL | undefined {
  const raw = text(value);
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** The source as the plate names it: its host, plus a handle when it has one. */
function sourceLabel(source: URL): string {
  const handle = source.pathname.split("/").find((segment) => segment.startsWith("@"));
  const host = source.hostname.replace(/^www\./, "");
  return (handle ? `${host}/${handle}` : host).toUpperCase();
}

function colorFor(label: string): string {
  let hash = 0;
  for (const char of label) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return DOT_COLORS[hash % DOT_COLORS.length];
}

/**
 * The silo a Bridgy-relayed mention came from, from the source URL Bridgy
 * files it under (`https://brid.gy/comment/mastodon/…`). Anything else is a
 * webmention somebody's own site sent.
 */
function bridgySilo(relay: URL | undefined): string | undefined {
  if (!relay || !/(^|\.)brid\.gy$/.test(relay.hostname)) return undefined;
  const [, , silo] = relay.pathname.split("/");
  return silo ? silo.toUpperCase() : "BRIDGY";
}

function kindOf(property: string | undefined, relay: URL | undefined): string {
  const silo = bridgySilo(relay);
  if (silo) return silo === "BRIDGY" ? "VIA BRIDGY" : `VIA BRIDGY · ${silo}`;
  return KIND_LABELS[property ?? ""] ?? "MENTION";
}

function mentionDate(entry: Record<string, unknown>): string | undefined {
  const raw = text(entry.published) ?? text(entry["wm-received"]);
  if (!raw) return undefined;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? undefined : formatDotDate(date);
}

function mentionText(entry: Record<string, unknown>): string | undefined {
  const content = record(entry.content);
  const raw = text(content?.text) ?? text(content?.html) ?? text(entry.summary);
  if (!raw) return undefined;
  const plain = stripMarkup(raw);
  return plain.length > 0 ? typesetText(capped(plain)) : undefined;
}

/** The site-relative path a mention points at, or nothing when it points elsewhere. */
function targetPath(entry: Record<string, unknown>, site: URL): string | undefined {
  const target = url(entry["wm-target"]) ?? url(entry["mention-of"]) ?? url(entry["in-reply-to"]);
  if (!target || target.origin !== site.origin) return undefined;
  return target.pathname.replace(/\/+$/, "") || "/";
}

export interface NormalizeOptions {
  /** The site the mentions must point at, as an absolute URL. */
  site: string;
  warn?: (message: string) => void;
}

/**
 * webmention.io's `children` array as the mention rows for each page it
 * names. Entries that are private, carry no readable comment, or point
 * somewhere other than this site are dropped: a like with nothing written on
 * it has no plate to render into.
 *
 * The newest mention of a page comes first, and one source mentioning one
 * page twice keeps its newest.
 */
export function normalizeWebmentions(children: unknown, options: NormalizeOptions): MentionTargets {
  const warn = options.warn ?? (() => {});
  const site = url(options.site);
  if (!site) throw new Error(`[garden-fetch] Not a site URL: ${options.site}`);
  if (!Array.isArray(children)) {
    warn("Feed carries no `children` array; treating it as empty.");
    return {};
  }

  const dated = new Map<string, Array<{ mention: Mention; at: number }>>();
  for (const child of children) {
    const entry = record(child);
    if (!entry) {
      warn("Skipped a feed item that is not an object.");
      continue;
    }
    if (entry["wm-private"] === true) continue;

    const path = targetPath(entry, site);
    const source = url(entry.url) ?? url(entry["wm-source"]);
    const date = mentionDate(entry);
    const body = mentionText(entry);
    if (!path || !source || !date) {
      warn(`Skipped mention ${String(entry["wm-id"] ?? "?")}: no target, source, or date.`);
      continue;
    }
    if (!body) continue;

    const label = sourceLabel(source);
    const mention: Mention = {
      source: source.href,
      label,
      color: colorFor(label),
      date,
      kind: kindOf(text(entry["wm-property"]), url(entry["wm-source"])),
      text: body,
    };
    dated.set(path, [
      ...(dated.get(path) ?? []),
      { mention, at: new Date(text(entry.published) ?? text(entry["wm-received"])!).getTime() },
    ]);
  }

  const targets: MentionTargets = {};
  for (const [path, rows] of dated) {
    const newestFirst = [...rows].sort((a, b) => b.at - a.at);
    const bySource = new Map<string, Mention>();
    for (const { mention } of newestFirst) {
      if (!bySource.has(mention.source)) bySource.set(mention.source, mention);
    }
    targets[path] = [...bySource.values()];
  }
  return targets;
}
