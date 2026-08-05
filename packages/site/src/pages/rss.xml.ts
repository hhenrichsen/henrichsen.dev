import rss from "@astrojs/rss";
import { getAllContent, canonicalPath } from "../content.config";
import type { AstroGlobal } from "astro";

export async function GET(context: AstroGlobal) {
  const collections = await getAllContent();

  const items = collections
    .map((post) => ({
      title: post.data.title ?? post.id,
      pubDate: post.data.date,
      description:
        "description" in post.data ? post.data.description : undefined,
      link: canonicalPath(post),
    }))
    .sort((a, b) => b.pubDate.getTime() - a.pubDate.getTime());

  return rss({
    title: "Hunter Henrichsen",
    description: "A collection of unorganized thoughts and ideas",
    site: context.site ?? new URL("https://henrichsen.dev"),
    trailingSlash: false,
    items,
  });
}
