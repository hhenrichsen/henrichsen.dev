/**
 * The publishing collections, once. Everything that used to spell this table
 * out per-consumer derives from it: the content config's canonical routes,
 * the wikilink index's directory→route map, the per-section feeds, and the
 * render stages' scan layout.
 *
 * `key` is the Astro collection name, `dir` the directory under the content
 * root, `route` the prefix entries publish under. They are not the same word
 * everywhere (`lectures` vs `lecture`, `guides` vs `/guide`), which is why
 * the table exists.
 */
const THOUGHTS = "A collection of unorganized thoughts and ideas";

export const COLLECTIONS = [
  { key: "blog", dir: "blog", route: "/blog", ext: ".mdx", title: "Blog", feed: THOUGHTS },
  { key: "guides", dir: "guides", route: "/guide", ext: ".mdx", title: "Guides", feed: THOUGHTS },
  {
    key: "lectures",
    dir: "lecture",
    route: "/lecture",
    ext: ".md",
    title: "Lectures",
    feed: THOUGHTS,
  },
  {
    key: "snippets",
    dir: "snippets",
    route: "/snippets",
    ext: ".mdx",
    title: "Snippets",
    feed: THOUGHTS,
  },
  {
    key: "enchiridion",
    dir: "enchiridion",
    route: "/enchiridion",
    ext: ".mdx",
    title: "Enchiridion",
    feed: "Learning notes, linked to each other and revised in place",
  },
  {
    key: "recipes",
    dir: "recipes",
    route: "/recipes",
    ext: ".mdx",
    title: "Recipes",
    feed: "Recipes as tables: ingredients down, steps across",
  },
] as const;

/** Collections whose entries each publish a page. */
export type EntryCollection = (typeof COLLECTIONS)[number]["key"];

export const ROUTE_BY_COLLECTION = Object.fromEntries(
  COLLECTIONS.map((c) => [c.key, c.route]),
) as Record<EntryCollection, string>;

/** Content directory → the route prefix its entries are published under. */
export const ROUTE_BY_DIRECTORY: Record<string, string> = Object.fromEntries(
  COLLECTIONS.map((c) => [c.dir, c.route]),
);
