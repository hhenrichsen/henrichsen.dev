import { createHash } from "node:crypto";
import {
  countBlocks,
  describeSection,
  plainExcerpt,
  scanExternalLinks,
  scanSections,
  scanTransclusions,
} from "@henrichsen.dev/plugins/markdown-scan";
import { blankCode, headingSlug, isAssetRef, scanWikilinks } from "@henrichsen.dev/plugins/wikilink";
import type { ExternalMetadata } from "./external/linkMetadata";
import { typesetText } from "@henrichsen.dev/plugins/rehype";
import { formatDotDate } from "./formatDate";
import { getReadingMinutes } from "./ReadingTime";
import type { Visibility } from "./draftMode";
import { resolveRoutes, type GraphEntry } from "./linkGraph";
import { slugKey } from "./contentIndex";
import {
  externalKey,
  type GardenCard,
  type GardenExternal,
  type GardenHeading,
  type GardenShard,
} from "../garden/shard";

// What a page's garden hover cards show, assembled once per build from the
// same entries the link graph reads. Every string lands here in its final
// form — typeset, formatted, cut to length — so a card is a lookup and a
// render, and the client ships no prose machinery of its own.
//
// One shard per page, holding only what that page's own links can ask for.
// The filename carries a hash of the bytes it serves, so a shard URL names
// one immutable body and public/_headers can cache it forever.

/** Longest an excerpt runs before it is cut at a word boundary. */
const EXCERPT_CHARS = 190;

/** Hash digits in a shard's filename. */
const HASH_CHARS = 16;

/** One page as the shard pass reads it. */
export interface GardenPage {
  /** The page's own path, e.g. `/blog/2026/a` or `/snippets`. */
  path: string;
  /** Every entry body the page renders as prose, in render order. */
  bodies: string[];
  /** Entries its cards may describe. Everything the build holds by default. */
  visibility?: Visibility;
}

/** One shard, ready to write. */
export interface GardenShardFile {
  /** Path of the page it serves. */
  page: string;
  /** Content-addressed URL the page points at. */
  url: string;
  /** The bytes served, and the bytes the URL hashes. */
  body: string;
}

/** Everything a shard could say about one entry. */
interface EntryFacts {
  title: string;
  card: GardenCard;
  headings: Record<string, GardenHeading>;
}

/** What one page's links ask of one entry. */
interface EntryNeed {
  card: boolean;
  headings: Set<string>;
}

function excerpt(markdown: string): string {
  return typesetText(plainExcerpt(markdown, EXCERPT_CHARS));
}

function retrievedDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : formatDotDate(date);
}

function factsOf(entry: GraphEntry): EntryFacts {
  const [lead, ...headings] = scanSections(entry.body);
  const minutes = getReadingMinutes(entry.body);
  return {
    title: entry.title,
    card: {
      collection: entry.type.toUpperCase(),
      date: formatDotDate(entry.date),
      ...(minutes === undefined ? {} : { readingTime: `${minutes} MIN` }),
      excerpt: excerpt(lead.body),
    },
    headings: Object.fromEntries(
      headings.map((section) => [
        section.slug,
        {
          text: typesetText(section.text),
          excerpt: excerpt(section.body),
          meta: describeSection(section.depth, countBlocks(section.body)),
        },
      ]),
    ),
  };
}

/**
 * Card data for every external URL the corpus has something to say about:
 * one it quotes in a `:::transclude`, or one the fetch stage has cached
 * metadata for. A link in neither gets no entry here and so gets no card —
 * the site knows nothing the link text doesn't already say.
 *
 * The first transclusion of a URL wins, so a page that quotes it twice, or
 * two pages that quote it, still describe one destination. A quote this site
 * chose also outranks the destination's own description, which is why the
 * cache only fills what the transclusion left empty.
 */
function externalTable(
  entries: GraphEntry[],
  metadata: Record<string, ExternalMetadata>,
): Record<string, GardenExternal> {
  const table: Record<string, GardenExternal> = {};
  for (const entry of entries) {
    for (const { attributes, body } of scanTransclusions(entry.body)) {
      const key = attributes.src ? externalKey(attributes.src) : undefined;
      if (!key || table[key]) continue;
      table[key] = {
        domain: (attributes.site ?? new URL(attributes.src).hostname.replace(/^www\./, ""))
          .toUpperCase(),
        ...(attributes.title ? { title: typesetText(attributes.title) } : {}),
        ...(attributes.author ? { author: attributes.author } : {}),
        quote: excerpt(body),
        ...(attributes.retrieved ? { retrieved: retrievedDate(attributes.retrieved) } : {}),
      };
    }
  }

  for (const [key, cached] of Object.entries(metadata)) {
    if (!cached.ok || !cached.domain) continue;
    const quoted = table[key];
    if (quoted) {
      if (!quoted.title && cached.title) quoted.title = cached.title;
      continue;
    }
    if (!cached.description) continue;
    table[key] = {
      domain: cached.domain,
      ...(cached.title ? { title: cached.title } : {}),
      quote: cached.description,
      retrieved: retrievedDate(cached.fetchedAt),
    };
  }
  return table;
}

/**
 * What `page` asks for, or null when it asks for nothing: a page whose links
 * the site can say nothing about gets no shard and so never fetches one.
 *
 * A link with no fragment wants the entry's own card; a link at a section
 * wants that section, and nothing else the entry holds. A fragment the entry
 * has no heading for lands on the entry, so it wants the card too.
 */
function shardFor(
  page: GardenPage,
  routes: Map<string, string>,
  facts: Map<string, EntryFacts>,
  external: Record<string, GardenExternal>,
): GardenShard | null {
  const needs = new Map<string, EntryNeed>();
  const linked = new Set<string>();

  for (const body of page.bodies) {
    for (const ref of scanWikilinks(blankCode(body))) {
      if (isAssetRef(ref)) continue;
      const href = routes.get(slugKey(ref.slug));
      const entry = href ? facts.get(href) : undefined;
      if (!href || !entry) continue;
      const need = needs.get(href) ?? { card: false, headings: new Set<string>() };
      const slug = ref.heading ? headingSlug(ref.heading) : undefined;
      if (slug && entry.headings[slug]) need.headings.add(slug);
      else need.card = true;
      needs.set(href, need);
    }

    for (const { url } of scanExternalLinks(body)) {
      const key = externalKey(url);
      if (key && external[key]) linked.add(key);
    }
  }

  if (needs.size === 0 && linked.size === 0) return null;

  const shard: GardenShard = { entries: {}, external: {} };
  for (const [href, need] of needs) {
    const entry = facts.get(href);
    if (!entry) continue;
    shard.entries[href] = {
      title: entry.title,
      ...(need.card ? { card: entry.card } : {}),
      headings: Object.fromEntries(
        [...need.headings].map((slug) => [slug, entry.headings[slug]]),
      ),
    };
  }
  for (const key of linked) shard.external[key] = external[key];
  return shard;
}

/**
 * JSON with every object's keys in sorted order, so a shard's bytes depend
 * on what it holds and not on the order a page happened to link things in.
 * That is what lets the filename's hash stand for the content.
 */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const rows = Object.entries(value as Record<string, unknown>)
      .filter(([, held]) => held !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, held]) => `${JSON.stringify(key)}:${stableStringify(held)}`);
    return `{${rows.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function shardUrl(page: string, body: string): string {
  const hash = createHash("sha256").update(body).digest("hex").slice(0, HASH_CHARS);
  const name = page.replace(/^\/+|\/+$/g, "") || "index";
  return `/garden/${name}-${hash}.json`;
}

/** The corpus as one visibility sees it, in the shapes a shard is cut from. */
interface CorpusView {
  routes: Map<string, string>;
  facts: Map<string, EntryFacts>;
  external: Record<string, GardenExternal>;
}

function viewOf(entries: GraphEntry[], metadata: Record<string, ExternalMetadata>): CorpusView {
  return {
    routes: resolveRoutes(entries),
    facts: new Map(entries.map((entry) => [entry.href, factsOf(entry)])),
    external: externalTable(entries, metadata),
  };
}

/**
 * One shard per page that has a card to show, each holding only the entries,
 * sections, and external descriptions its own links can reach — and only
 * those its own visibility can see.
 */
export function buildGardenShards(
  pages: GardenPage[],
  entries: GraphEntry[],
  metadata: Record<string, ExternalMetadata> = {},
): GardenShardFile[] {
  const views = new Map<Visibility, CorpusView>();
  const view = (visibility: Visibility): CorpusView => {
    const held = views.get(visibility);
    if (held) return held;
    const built = viewOf(
      visibility === "all" ? entries : entries.filter((entry) => !entry.draft),
      metadata,
    );
    views.set(visibility, built);
    return built;
  };

  const files: GardenShardFile[] = [];
  for (const page of pages) {
    const { routes, facts, external } = view(page.visibility ?? "all");
    const shard = shardFor(page, routes, facts, external);
    if (!shard) continue;
    const body = stableStringify(shard);
    files.push({ page: page.path, url: shardUrl(page.path, body), body });
  }
  return files;
}
