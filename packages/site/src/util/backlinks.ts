import { getGraphEntries } from "./gardenCorpus";
import { buildLinkGraph, type Backlink, type LinkGraph } from "./linkGraph";

// The graph is built once per build from the published corpus and held for
// the rest of it, so every page reads the same edges and none of them are
// carried over from a previous build.

let graph: Promise<LinkGraph> | undefined;

/** Entries that link to `href`, newest first. Empty when nothing does. */
export async function getBacklinks(href: string): Promise<Backlink[]> {
  graph ??= getGraphEntries().then(buildLinkGraph);
  return (await graph).get(href) ?? [];
}
