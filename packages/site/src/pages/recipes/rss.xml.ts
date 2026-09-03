import rss from "@astrojs/rss";
import type { AstroGlobal } from "astro";
import { getPublishedCollection, canonicalPath } from "../../content.config";

export async function GET(context: AstroGlobal) {
  const recipes = await getPublishedCollection("recipes");

  const items = recipes
    .map((recipe) => ({
      title: recipe.data.title,
      pubDate: recipe.data.date,
      description: recipe.data.yield,
      link: canonicalPath(recipe),
    }))
    .sort((a, b) => b.pubDate.getTime() - a.pubDate.getTime());

  return rss({
    title: "Recipes | Hunter Henrichsen",
    description: "Recipes as tables: ingredients down, steps across",
    site: context.site ?? new URL("https://henrichsen.dev"),
    trailingSlash: false,
    items,
  });
}
