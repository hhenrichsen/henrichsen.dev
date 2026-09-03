import {
  blankCode,
  extractSentence,
  isAssetRef,
  scanWikilinks,
  wikilinkLabel,
  type SentenceQuote,
  type WikilinkRef,
} from "@henrichsen.dev/plugins/wikilink";
import { slugAliases, slugKey } from "./contentIndex";

// The site's link graph: every wikilink edge in the published corpus,
// collected once per build from the entries' own markdown with the same
// scanner the remark plugins parse with, and against the same slug aliases
// they resolve with. Nothing is written to disk and nothing is read from a
// previous build, so backlinks can never be stale.

/** One inbound edge, as the target's "Linked from" row renders it. */
export interface Backlink {
  sourceHref: string;
  sourceTitle: string;
  /** Frontmatter `type`, the row's kicker and its border color. */
  sourceType: string;
  sourceDate: Date;
  /** Heading the link aimed at, when it aimed at one. */
  heading?: string;
  quote: SentenceQuote;
}

export type LinkGraph = Map<string, Backlink[]>;

/** One entry as the graph pass reads it. */
export interface GraphEntry {
  href: string;
  title: string;
  type: string;
  date: Date;
  body: string;
  /** Absent from every surface a public reader can reach. */
  draft?: boolean;
}

/**
 * Where every shorthand a wikilink can name resolves to. A slug that two
 * entries both answer to resolves to nothing, matching the content index the
 * markdown pipeline resolves against.
 */
export function resolveRoutes(entries: GraphEntry[]): Map<string, string> {
  const claims = new Map<string, string[]>();
  for (const entry of entries) {
    for (const alias of slugAliases(entry.href)) {
      claims.set(alias, [...(claims.get(alias) ?? []), entry.href]);
    }
  }
  const routes = new Map<string, string>();
  for (const [alias, hrefs] of claims) {
    if (hrefs.length === 1) routes.set(alias, hrefs[0]);
  }
  return routes;
}

/** Every wikilink edge among `entries`, keyed by the href each one points at. */
export function buildLinkGraph(entries: GraphEntry[]): LinkGraph {
  const titles = new Map(entries.map((entry) => [entry.href, entry.title]));
  const routes = resolveRoutes(entries);

  const edges: LinkGraph = new Map();
  for (const entry of entries) {
    const body = blankCode(entry.body);
    // One row per source, and the quote comes from the first ref that sits
    // in a sentence: an embed on a line of its own has no sentence around
    // it to quote, so it only speaks for the pair when nothing else does.
    const quoted = new Map<string, WikilinkRef>();
    for (const ref of scanWikilinks(body)) {
      if (isAssetRef(ref)) continue;
      const targetHref = routes.get(slugKey(ref.slug));
      // A link back to the page the reader is already on is not a
      // connection between two entries.
      if (!targetHref || targetHref === entry.href) continue;
      const held = quoted.get(targetHref);
      if (!held || (held.embed && !ref.embed)) quoted.set(targetHref, ref);
    }

    for (const [targetHref, ref] of quoted) {
      edges.set(targetHref, [
        ...(edges.get(targetHref) ?? []),
        {
          sourceHref: entry.href,
          sourceTitle: entry.title,
          sourceType: entry.type,
          sourceDate: entry.date,
          heading: ref.heading,
          quote: extractSentence(body, ref, wikilinkLabel(ref, titles.get(targetHref))),
        },
      ]);
    }
  }

  for (const rows of edges.values()) {
    rows.sort((a, b) => b.sourceDate.getTime() - a.sourceDate.getTime());
  }
  return edges;
}
