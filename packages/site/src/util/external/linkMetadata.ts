import { typesetText } from "@henrichsen.dev/plugins/rehype";
import { stripMarkup } from "./webmentions";

// What the fetch stage learns about an external page, and the rules for when
// it is worth asking again. Remote HTML is untrusted: only its title,
// description, and site name are read, and each arrives as plain text.

/** Longest a cached title and description run. */
export const TITLE_CHARS = 120;
export const DESCRIPTION_CHARS = 240;

/** Days a hit stays fresh, and days before a miss is worth retrying. */
export const FRESH_DAYS = 30;
export const RETRY_DAYS = 7;

/** One external URL's cache row. A miss is a row too — it is why not to refetch. */
export interface ExternalMetadata {
  /** ISO instant of the attempt. */
  fetchedAt: string;
  ok: boolean;
  /** `JVNS.CA`, present on a hit. */
  domain?: string;
  title?: string;
  description?: string;
  siteName?: string;
}

export interface LinkMetadataFile {
  version: 1;
  /** The command that rewrites this file, so the file says how to refresh itself. */
  refresh: string;
  /** ISO instant the fetch stage last wrote this file. */
  generated: string;
  /** Keyed by `externalKey`. */
  entries: Record<string, ExternalMetadata>;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** True when `entry` is old enough to ask again. A miss ages out faster. */
export function isStale(entry: ExternalMetadata, now: Date): boolean {
  const at = new Date(entry.fetchedAt).getTime();
  if (Number.isNaN(at)) return true;
  return now.getTime() - at > (entry.ok ? FRESH_DAYS : RETRY_DAYS) * DAY_MS;
}

/** What a refresh run keeps, what it asks about again, and what it drops. */
export interface RefreshPlan {
  keep: Record<string, ExternalMetadata>;
  /** Key → the URL to ask, for rows that are missing or aged out. */
  refetch: Map<string, string>;
  /** Rows the corpus no longer links to. */
  pruned: number;
}

/**
 * The plan for one refresh of `held` against the URLs `urls` the corpus links
 * to now. Pruning and collecting are the same step: only URLs still linked
 * carry forward, so prose that dropped a link drops its cache row.
 */
export function planRefresh(
  urls: Map<string, string>,
  held: Record<string, ExternalMetadata>,
  now: Date,
): RefreshPlan {
  const keep: Record<string, ExternalMetadata> = {};
  const refetch = new Map<string, string>();
  for (const [key, url] of urls) {
    const cached = held[key];
    if (cached && !isStale(cached, now)) keep[key] = cached;
    else refetch.set(key, url);
  }
  return {
    keep,
    refetch,
    pruned: Object.keys(held).filter((key) => !urls.has(key)).length,
  };
}

function cut(value: string, maxChars: number): string {
  const text = typesetText(stripMarkup(value));
  if (text.length <= maxChars) return text;
  const slice = text.slice(0, maxChars);
  const lastSpace = slice.lastIndexOf(" ");
  return `${(lastSpace > 0 ? slice.slice(0, lastSpace) : slice).replace(/[\s,;:.!?—–-]+$/, "")}…`;
}

const META_TAG = /<meta\b[^>]*>/gi;
const ATTRIBUTE = /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s">]+))/g;
const TITLE_TAG = /<title\b[^>]*>([\s\S]*?)<\/title>/i;

/** A page's `<meta>` tags, keyed by whichever of name/property they carry. */
function metaTags(html: string): Map<string, string> {
  const tags = new Map<string, string>();
  for (const [tag] of html.matchAll(META_TAG)) {
    const attributes: Record<string, string> = {};
    for (const match of tag.matchAll(ATTRIBUTE)) {
      attributes[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? "";
    }
    const key = (attributes.property ?? attributes.name)?.toLowerCase();
    const content = attributes.content;
    if (key && content && !tags.has(key)) tags.set(key, content);
  }
  return tags;
}

/**
 * The card fields `html` offers for the page at `url`. Open Graph wins over
 * the document's own title and description, since it is what the page's
 * author wrote for exactly this purpose.
 *
 * A page with neither a title nor a description says nothing worth a card,
 * so it records as a miss.
 */
export function parsePageMetadata(html: string, url: string, at: Date): ExternalMetadata {
  const tags = metaTags(html);
  const title = tags.get("og:title") ?? TITLE_TAG.exec(html)?.[1];
  const description = tags.get("og:description") ?? tags.get("description");
  const siteName = tags.get("og:site_name");
  const fetchedAt = at.toISOString();
  if (!title && !description) return { fetchedAt, ok: false };

  return {
    fetchedAt,
    ok: true,
    domain: new URL(url).hostname.replace(/^www\./, "").toUpperCase(),
    ...(title ? { title: cut(title, TITLE_CHARS) } : {}),
    ...(description ? { description: cut(description, DESCRIPTION_CHARS) } : {}),
    ...(siteName ? { siteName: cut(siteName, TITLE_CHARS) } : {}),
  };
}
