import { canonicalPath, collectionIndexPath, getAllContent } from "../content.config";
import { displayTitle } from "./DisplayTitle";
import type { GraphEntry } from "./linkGraph";
import type { GardenPage } from "./gardenShard";

// The published corpus in the shapes every garden build pass reads it in:
// the entries a link can point at, and the pages that carry those links.
// Collected once and held for the rest of the build, so the link graph and
// the hover-card shards describe the same set of entries and neither carries
// anything over from a previous build.

const SNIPPET_STREAM = collectionIndexPath("snippets");

let entries: Promise<GraphEntry[]> | undefined;
let pages: Promise<GardenPage[]> | undefined;

export function getGraphEntries(): Promise<GraphEntry[]> {
  entries ??= getAllContent().then((content) =>
    content.map((entry) => ({
      href: canonicalPath(entry),
      title: displayTitle(entry.data, entry.id),
      type: entry.data.type,
      date: entry.data.date,
      body: entry.body ?? "",
    })),
  );
  return entries;
}

/**
 * Every page whose prose can carry a hover-card trigger: each entry's own
 * page, plus the snippet stream, which renders every published snippet's
 * body on one page and so carries all of their links at once.
 */
export function getGardenPages(): Promise<GardenPage[]> {
  pages ??= getAllContent().then((content) => [
    ...content.map((entry) => ({
      path: canonicalPath(entry),
      bodies: [entry.body ?? ""],
    })),
    {
      path: SNIPPET_STREAM,
      bodies: content
        .filter((entry) => entry.collection === "snippets")
        .map((entry) => entry.body ?? ""),
    },
  ]);
  return pages;
}
