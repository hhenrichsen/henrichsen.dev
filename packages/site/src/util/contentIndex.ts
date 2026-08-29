import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { headingSlug } from "@henrichsen.dev/plugins/wikilink";
import { scanSections } from "@henrichsen.dev/plugins/markdown-scan";
import type {
  TranscludedSection,
  WikilinkResolution,
} from "@henrichsen.dev/plugins/remark-garden";
import { displayTitle } from "./DisplayTitle";

// The wikilink and transclusion resolvers the markdown pipeline runs on.
// They resolve while a page is being compiled, well before `astro:content`
// can be awaited, so this reads the collection files directly rather than
// going through getCollection(). Content that reaches a READER still comes
// from Astro; this index only answers "what does this slug point at".

const CONTENT_ROOT = fileURLToPath(new URL("../content/", import.meta.url));

/** Content directory → the route prefix its entries are published under. */
const ROUTE_PREFIXES: Record<string, string> = {
  blog: "/blog",
  guides: "/guide",
  lecture: "/lecture",
  snippets: "/snippets",
};

interface IndexedEntry {
  href: string;
  title: string;
  /** Footer kicker, from frontmatter `type`. */
  collection: string;
  date?: Date;
  /** Body with the frontmatter block removed. */
  body: string;
}

function markdownFiles(directory: string): string[] {
  let names: string[];
  try {
    names = readdirSync(directory);
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const name of names) {
    const full = path.join(directory, name);
    if (statSync(full).isDirectory()) files.push(...markdownFiles(full));
    else if (/\.mdx?$/.test(name) && !name.startsWith("_")) files.push(full);
  }
  return files;
}

function splitFrontmatter(source: string): { data: Record<string, unknown>; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(source);
  if (!match) return { data: {}, body: source };
  const parsed: unknown = parseYaml(match[1]);
  const data = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  return { data, body: source.slice(match[0].length) };
}

function asDate(value: unknown): Date | undefined {
  if (value instanceof Date) return value;
  if (typeof value === "string" || typeof value === "number") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? undefined : date;
  }
  return undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function readEntry(directory: string, file: string): IndexedEntry | undefined {
  const base = path.join(CONTENT_ROOT, directory);
  const id = path
    .relative(base, file)
    .replace(/\.mdx?$/, "")
    .replaceAll(path.sep, "/");
  const { data, body } = splitFrontmatter(readFileSync(file, "utf8"));
  const type = asString(data.type);
  if (!type) return undefined;
  return {
    href: `${ROUTE_PREFIXES[directory]}/${id}`,
    title: displayTitle({ title: asString(data.title), link: asString(data.link) }, id),
    collection: type.toUpperCase(),
    date: asDate(data.updated) ?? asDate(data.date),
    body,
  };
}

/**
 * Every collection file's body, drafts included, for passes that scan the
 * whole corpus outside a build — the fetch stage collects the external URLs
 * it goes looking for this way.
 */
export function contentBodies(): string[] {
  return Object.keys(ROUTE_PREFIXES).flatMap((directory) =>
    markdownFiles(path.join(CONTENT_ROOT, directory)).map(
      (file) => splitFrontmatter(readFileSync(file, "utf8")).body,
    ),
  );
}

/**
 * Every collection file's frontmatter, drafts included, for passes that need
 * the corpus outside a build — the search vocabulary is derived this way.
 */
export function contentFrontmatter(): Record<string, unknown>[] {
  return Object.keys(ROUTE_PREFIXES).flatMap((directory) =>
    markdownFiles(path.join(CONTENT_ROOT, directory)).map(
      (file) => splitFrontmatter(readFileSync(file, "utf8")).data,
    ),
  );
}

/**
 * Every name a slug may be written as for the entry published at `href`.
 * The full id is authoritative; the bare basename and its route-qualified
 * forms are conveniences. Shared with the link-graph pass so both sides
 * answer a slug the same way.
 */
export function slugAliases(href: string): Set<string> {
  const [, segment, ...rest] = href.split("/");
  const id = rest.join("/");
  const basename = rest[rest.length - 1] ?? "";
  return new Set(
    [id, basename, `${segment}/${basename}`, `${segment}/${id}`].map((alias) =>
      alias.toLowerCase(),
    ),
  );
}

/** A slug in the form the alias sets are keyed by. */
export function slugKey(slug: string): string {
  return slug.replace(/^\/+|\/+$/g, "").toLowerCase();
}

function buildIndex(): Map<string, IndexedEntry> {
  const claims = new Map<string, IndexedEntry[]>();
  for (const directory of Object.keys(ROUTE_PREFIXES)) {
    for (const file of markdownFiles(path.join(CONTENT_ROOT, directory))) {
      const entry = readEntry(directory, file);
      if (!entry) continue;
      for (const alias of slugAliases(entry.href)) {
        claims.set(alias, [...(claims.get(alias) ?? []), entry]);
      }
    }
  }
  // A shorthand two entries both answer to resolves to nothing rather than
  // to a guess; the author sees the broken-link treatment and the warning,
  // and writes the full id.
  const index = new Map<string, IndexedEntry>();
  for (const [key, entries] of claims) {
    if (entries.length === 1) index.set(key, entries[0]);
  }
  return index;
}

// Content files change while a dev server runs, so the index is only
// cached outright for a production build; otherwise it ages out fast
// enough that an edit shows up on the next compile.
const CACHE_MS = process.env.NODE_ENV === "production" ? Infinity : 500;
let cached: Map<string, IndexedEntry> | undefined;
let cachedAt = 0;

function index(): Map<string, IndexedEntry> {
  const now = Date.now();
  if (!cached || now - cachedAt > CACHE_MS) {
    cached = buildIndex();
    cachedAt = now;
  }
  return cached;
}

function lookup(slug: string): IndexedEntry | undefined {
  return index().get(slugKey(slug));
}

/** Route and title for a wikilink's slug. */
export function resolveWikilink(slug: string): WikilinkResolution | undefined {
  const entry = lookup(slug);
  return entry ? { href: entry.href, title: entry.title } : undefined;
}

/**
 * The prose under `heading`. With no heading named, the entry's lead
 * section: everything above its first heading.
 */
function sectionOf(body: string, heading?: string): { text: string; title?: string } | undefined {
  const sections = scanSections(body);
  if (!heading) {
    const [lead] = sections;
    return lead.body.length > 0 ? { text: lead.body } : undefined;
  }
  const wanted = headingSlug(heading);
  const section = sections.find((candidate) => candidate.slug === wanted);
  return section ? { text: section.body, title: section.text } : undefined;
}

/** The section a `![[slug#heading]]` embed pulls in. */
export function resolveSection(slug: string, heading?: string): TranscludedSection | undefined {
  const entry = lookup(slug);
  if (!entry) return undefined;
  const section = sectionOf(entry.body, heading);
  if (!section) return undefined;
  return {
    href: heading ? `${entry.href}#${headingSlug(heading)}` : entry.href,
    title: entry.title,
    headingText: section.title,
    collection: entry.collection,
    date: entry.date,
    markdown: section.text,
  };
}
