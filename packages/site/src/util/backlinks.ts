import { getGraphEntries } from "./gardenCorpus";
import type { Visibility } from "./draftMode";
import { buildLinkGraph, type Backlink, type LinkGraph } from "./linkGraph";

// One graph per visibility, built once per build from the corpus that
// visibility can see and held for the rest of it, so every page reads the
// same edges and none of them are carried over from a previous build. A
// public page never learns that a draft points at it.

const graphs = new Map<Visibility, Promise<LinkGraph>>();

function graph(visibility: Visibility): Promise<LinkGraph> {
  const held = graphs.get(visibility);
  if (held) return held;
  const built = getGraphEntries(visibility).then(buildLinkGraph);
  graphs.set(visibility, built);
  return built;
}

/** Entries `visibility` can see that link to `href`, newest first. */
export async function getBacklinks(href: string, visibility: Visibility): Promise<Backlink[]> {
  return (await graph(visibility)).get(href) ?? [];
}
