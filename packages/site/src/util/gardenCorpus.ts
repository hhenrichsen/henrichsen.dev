import { canonicalPath, collectionIndexPath, getRenderableContent } from "../content.config";
import { displayTitle } from "./DisplayTitle";
import { visibilityOf, type Visibility } from "./draftMode";
import type { GraphEntry } from "./linkGraph";
import type { GardenPage } from "./gardenShard";

// The built corpus in the shapes every garden build pass reads it in: the
// entries a link can point at, and the pages that carry those links. Each
// page is tagged with what it may see, so a public page's cards and backlinks
// are drawn from the public entries alone. Collected once and held for the
// rest of the build, so the link graph and the hover-card shards describe the
// same set of entries and neither carries anything over from a previous build.

const SNIPPET_STREAM = collectionIndexPath("snippets");

let entries: Promise<GraphEntry[]> | undefined;
let pages: Promise<GardenPage[]> | undefined;

function allEntries(): Promise<GraphEntry[]> {
  entries ??= getRenderableContent().then((content) =>
    content.map((entry) => ({
      href: canonicalPath(entry),
      title: displayTitle(entry.data, entry.id),
      type: entry.data.type,
      date: entry.data.date,
      body: entry.body ?? "",
      draft: entry.data.draft === true,
    })),
  );
  return entries;
}

export async function getGraphEntries(visibility: Visibility): Promise<GraphEntry[]> {
  const all = await allEntries();
  return visibility === "all" ? all : all.filter((entry) => !entry.draft);
}

/**
 * Every page whose prose can carry a hover-card trigger: each entry's own
 * page, plus the snippet stream, which renders every published snippet's
 * body on one page and so carries all of their links at once.
 */
export function getGardenPages(): Promise<GardenPage[]> {
  const stream = visibilityOf(false);
  pages ??= allEntries().then((content) => [
    ...content.map((entry) => ({
      path: entry.href,
      bodies: [entry.body],
      visibility: visibilityOf(Boolean(entry.draft)),
    })),
    {
      path: SNIPPET_STREAM,
      bodies: content
        .filter(
          (entry) =>
            entry.href.startsWith(`${SNIPPET_STREAM}/`) &&
            (stream === "all" || !entry.draft),
        )
        .map((entry) => entry.body),
      visibility: stream,
    },
  ]);
  return pages;
}
