import rss from "@astrojs/rss";
import type { AstroGlobal } from "astro";
import { getPublishedCollection, canonicalPath } from "../../content.config";
import type { EntryCollection } from "../../util/collections";
import { COLLECTIONS } from "../../util/collections";

export function getStaticPaths() {
  return COLLECTIONS.map((collection) => ({
    params: { section: collection.route.slice(1) },
    props: { key: collection.key, title: collection.title, feed: collection.feed },
  }));
}

interface Props {
  key: EntryCollection;
  title: string;
  feed: string;
}

export async function GET(context: AstroGlobal & { props: Props }) {
  const { key, title, feed } = context.props;
  const entries = await getPublishedCollection(key);

  const items = entries
    .map((entry) => ({
      title: entry.data.title ?? entry.id,
      pubDate: entry.data.date,
      // A collection carries at most one of these; a lecture or a note
      // carries neither and its items have no description at all.
      description:
        "description" in entry.data
          ? entry.data.description
          : "yield" in entry.data
            ? entry.data.yield
            : undefined,
      link: canonicalPath(entry),
    }))
    .sort((a, b) => b.pubDate.getTime() - a.pubDate.getTime());

  return rss({
    title: `${title} | Hunter Henrichsen`,
    description: feed,
    site: context.site ?? new URL("https://henrichsen.dev"),
    trailingSlash: false,
    items,
  });
}
