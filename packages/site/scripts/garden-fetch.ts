import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scanExternalLinks } from "@henrichsen.dev/plugins/markdown-scan";
import { externalKey } from "../src/garden/shard";
import { contentBodies } from "../src/util/contentIndex";
import {
  parsePageMetadata,
  planRefresh,
  type ExternalMetadata,
  type LinkMetadataFile,
} from "../src/util/external/linkMetadata";
import { normalizeWebmentions, type MentionFile } from "../src/util/external/webmentions";

// The site's external-data stage, the posters pattern applied to the network:
// this is the only code that reaches the internet, it runs on the author's
// machine, and it writes committed JSON the build then consumes offline.
// `bun run build` never calls it, so a deploy is hermetic.
//
//   bun run garden-fetch            both feeds
//   bun run garden-fetch mentions   webmention.io only
//   bun run garden-fetch links      external link metadata only
//
// Environment:
//   WEBMENTION_IO_TOKEN  required for `mentions`. Read here and sent only to
//                        webmention.io; never written to any output.
//   BRIDGY_TOKEN         optional, and currently unused — Bridgy backfeeds
//                        into webmention.io, which already carries the author,
//                        silo URL, and text these plates render. The script
//                        says so and sends it nowhere.
//   GARDEN_SITE          the site to collect mentions for. Defaults to
//                        https://henrichsen.dev.

const DEFAULT_SITE = "https://henrichsen.dev";
const DATA_ROOT = fileURLToPath(new URL("../src/data/external/", import.meta.url));
const MENTIONS_PATH = path.join(DATA_ROOT, "webmentions.json");
const METADATA_PATH = path.join(DATA_ROOT, "link-metadata.json");

const REQUEST_TIMEOUT_MS = 10_000;
const MAX_BYTES = 512 * 1024;
/** Pages per webmention.io request, and the ceiling on how many we ask for. */
const PAGE_SIZE = 200;
const MAX_PAGES = 25;
/** Politeness: one host at a time, this far apart, this many hosts at once. */
const HOST_DELAY_MS = 1_000;
const HOST_CONCURRENCY = 6;

const USER_AGENT = `henrichsen.dev-garden-fetch (+${DEFAULT_SITE})`;

function log(message: string): void {
  console.log(`[garden-fetch] ${message}`);
}

function warn(message: string): void {
  console.warn(`[garden-fetch] ${message}`);
}

function writeAtomic(file: string, value: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(tmp, file);
}

function readFile<T>(file: string): T | undefined {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return undefined;
  }
}

async function getText(url: string, accept: string): Promise<string | undefined> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: abort.signal,
      redirect: "follow",
      headers: { accept, "user-agent": USER_AGENT },
    });
    if (!response.ok) {
      warn(`${url} answered ${response.status}.`);
      return undefined;
    }
    const body = await response.text();
    return body.slice(0, MAX_BYTES);
  } catch (error) {
    warn(`${url} failed: ${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

// ---- webmentions ----

async function fetchMentions(site: string): Promise<void> {
  const token = process.env.WEBMENTION_IO_TOKEN;
  if (!token) {
    console.error(
      "[garden-fetch] WEBMENTION_IO_TOKEN is not set. Export it and re-run; it is read " +
        "here and sent only to webmention.io.",
    );
    process.exitCode = 1;
    return;
  }
  if (process.env.BRIDGY_TOKEN) {
    log("BRIDGY_TOKEN is set but unused: Bridgy backfeeds through webmention.io.");
  }

  const domain = new URL(site).hostname;
  const children: unknown[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const query = new URLSearchParams({
      domain,
      token,
      "per-page": String(PAGE_SIZE),
      page: String(page),
    });
    const body = await getText(
      `https://webmention.io/api/mentions.jf2?${query}`,
      "application/json",
    );
    if (body === undefined) {
      console.error("[garden-fetch] webmention.io did not answer; leaving the file as it was.");
      process.exitCode = 1;
      return;
    }
    let feed: unknown;
    try {
      feed = JSON.parse(body);
    } catch {
      console.error("[garden-fetch] webmention.io answered with something that is not JSON.");
      process.exitCode = 1;
      return;
    }
    const batch =
      feed && typeof feed === "object" ? (feed as { children?: unknown }).children : undefined;
    if (!Array.isArray(batch)) {
      warn("Feed page carries no `children` array; stopping here.");
      break;
    }
    children.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }

  const targets = normalizeWebmentions(children, { site, warn });
  const file: MentionFile = {
    version: 1,
    refresh: "bun run garden-fetch mentions",
    generated: new Date().toISOString(),
    targets: Object.fromEntries(Object.entries(targets).sort(([a], [b]) => a.localeCompare(b))),
  };
  writeAtomic(MENTIONS_PATH, file);
  const rows = Object.values(targets).reduce((sum, list) => sum + list.length, 0);
  log(`${rows} mentions across ${Object.keys(targets).length} pages → ${MENTIONS_PATH}`);
}

// ---- external link metadata ----

/** Every external URL the corpus links to, in the form the manifest keys by. */
function corpusUrls(): Map<string, string> {
  const urls = new Map<string, string>();
  for (const body of contentBodies()) {
    for (const { url } of scanExternalLinks(body)) {
      const key = externalKey(url);
      if (key && !urls.has(key)) urls.set(key, url);
    }
  }
  return urls;
}

function byHost(urls: Map<string, string>): Map<string, Array<[string, string]>> {
  const groups = new Map<string, Array<[string, string]>>();
  for (const pair of urls) {
    const host = new URL(pair[1]).hostname;
    groups.set(host, [...(groups.get(host) ?? []), pair]);
  }
  return groups;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function fetchLinkMetadata(): Promise<void> {
  const now = new Date();
  const urls = corpusUrls();
  const held = readFile<LinkMetadataFile>(METADATA_PATH)?.entries ?? {};
  const { keep: entries, refetch, pruned } = planRefresh(urls, held, now);

  const groups = [...byHost(refetch).values()];
  let cursor = 0;
  let hits = 0;
  let misses = 0;
  const worker = async (): Promise<void> => {
    for (let index = cursor++; index < groups.length; index = cursor++) {
      for (const [position, [key, url]] of groups[index].entries()) {
        if (position > 0) await sleep(HOST_DELAY_MS);
        const html = await getText(url, "text/html,application/xhtml+xml");
        const entry: ExternalMetadata =
          html === undefined
            ? { fetchedAt: new Date().toISOString(), ok: false }
            : parsePageMetadata(html, url, new Date());
        // A host that is down today does not delete what it said last month:
        // a failed refresh keeps the row it had, and asks again next run.
        const previous = held[key];
        entries[key] = !entry.ok && previous?.ok ? previous : entry;
        if (entry.ok) hits++;
        else misses++;
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(HOST_CONCURRENCY, groups.length) }, () => worker()),
  );

  const file: LinkMetadataFile = {
    version: 1,
    refresh: "bun run garden-fetch links",
    generated: now.toISOString(),
    entries: Object.fromEntries(Object.entries(entries).sort(([a], [b]) => a.localeCompare(b))),
  };
  writeAtomic(METADATA_PATH, file);
  log(
    `${urls.size} URLs in the corpus, ${refetch.size} refetched (${hits} hits, ${misses} misses), ` +
      `${pruned} pruned → ${METADATA_PATH}`,
  );
}

const feed = process.argv[2] ?? "all";
const site = process.env.GARDEN_SITE ?? DEFAULT_SITE;
if (feed === "all" || feed === "mentions") await fetchMentions(site);
if (feed === "all" || feed === "links") await fetchLinkMetadata();
if (!["all", "mentions", "links"].includes(feed)) {
  console.error(`[garden-fetch] Unknown feed "${feed}". Use "mentions", "links", or nothing.`);
  process.exitCode = 1;
}
