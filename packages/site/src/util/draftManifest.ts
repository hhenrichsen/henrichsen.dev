import { blankCode, isAssetRef, scanWikilinks } from "@henrichsen.dev/plugins/wikilink";
import { slugKey } from "./contentIndex";
import type { DraftMode } from "./draftMode";

// The gate list a DRAFT_SERVE build hands the edge: every path that exists
// only because a draft does. A draft's own deck, OG card, and hover-card
// shard travel with it, and so does any other draft it pulls prose from —
// holding one draft's key must be enough to read that draft whole. Public
// pages a draft merely links are public already and are not listed.

export const DRAFT_MANIFEST_VERSION = 1;

/** One draft as the manifest pass reads it. */
export interface DraftPage {
  /** Served path of the draft's own page. */
  path: string;
  /** The draft's markdown, for the embeds it pulls in. */
  body: string;
  /** Files served only with this draft: its deck, OG card, and shard. */
  assets: string[];
}

export interface DraftManifest {
  version: number;
  /**
   * The build that wrote this file. Only a `serve` build gates anything, so
   * this is what a deploy checks before it publishes an artifact to the gate.
   */
  mode: DraftMode;
  drafts: Record<string, { assets: string[] }>;
}

/** Draft pages `page` embeds directly. */
function embedded(page: DraftPage, routes: Map<string, string>, drafts: Set<string>): string[] {
  const found = new Set<string>();
  for (const ref of scanWikilinks(blankCode(page.body))) {
    if (!ref.embed || isAssetRef(ref)) continue;
    const href = routes.get(slugKey(ref.slug));
    if (href && href !== page.path && drafts.has(href)) found.add(href);
  }
  return [...found];
}

/**
 * `routes` resolves a wikilink slug the way a draft page does — against the
 * whole corpus — so a draft embedding another draft is seen here.
 */
export function buildDraftManifest(
  pages: DraftPage[],
  routes: Map<string, string>,
  mode: DraftMode,
): DraftManifest {
  const byPath = new Map(pages.map((page) => [page.path, page]));
  const drafts = new Set(byPath.keys());

  const manifest: DraftManifest = { version: DRAFT_MANIFEST_VERSION, mode, drafts: {} };
  for (const page of [...pages].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    const reached = new Set<string>();
    const pending = embedded(page, routes, drafts);
    while (pending.length > 0) {
      const href = pending.pop() as string;
      if (href === page.path || reached.has(href)) continue;
      reached.add(href);
      const next = byPath.get(href);
      if (next) pending.push(...embedded(next, routes, drafts));
    }
    // The closure, flattened here rather than re-walked per request: a key
    // for this draft may serve it, its own assets, every draft it embeds,
    // and those drafts' assets.
    const embeddedAssets = [...reached].flatMap((href) => byPath.get(href)?.assets ?? []);
    manifest.drafts[page.path] = {
      assets: [...new Set([...page.assets, ...[...reached].sort(), ...embeddedAssets])],
    };
  }
  return manifest;
}
