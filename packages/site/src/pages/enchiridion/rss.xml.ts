import rss from "@astrojs/rss";
import type { AstroGlobal } from "astro";
import { getPublishedCollection, canonicalPath } from "../../content.config";

export async function GET(context: AstroGlobal) {
  const notes = await getPublishedCollection("enchiridion");

  const items = notes
    .map((note) => ({
      title: note.data.title,
      pubDate: note.data.date,
      link: canonicalPath(note),
    }))
    .sort((a, b) => b.pubDate.getTime() - a.pubDate.getTime());

  return rss({
    title: "Enchiridion | Hunter Henrichsen",
    description: "Learning notes, linked to each other and revised in place",
    site: context.site ?? new URL("https://henrichsen.dev"),
    trailingSlash: false,
    items,
  });
}
