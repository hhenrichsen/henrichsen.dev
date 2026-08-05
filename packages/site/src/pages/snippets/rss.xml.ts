import rss from "@astrojs/rss";
import type { AstroGlobal } from "astro";
import { getPublishedCollection, canonicalPath } from "../../content.config";

export async function GET(context: AstroGlobal) {
  const collections = await getPublishedCollection("snippets");

  const items = collections
    .map((post) => ({
      title: post.data.title ?? post.id,
      pubDate: post.data.date,
      description: post.data.description,
      link: canonicalPath(post),
    }))
    .sort((a, b) => b.pubDate.getTime() - a.pubDate.getTime());

  return rss({
    title: "Snippets | Hunter Henrichsen",
    description: "A collection of unorganized thoughts and ideas",
    site: context.site ?? new URL("https://henrichsen.dev"),
    trailingSlash: false,
    items,
  });
}
