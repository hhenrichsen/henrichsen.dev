import { glob } from "astro/loaders";
// Import utilities from `astro:content`
import { z, defineCollection, getCollection } from "astro:content";
import type { CollectionEntry } from "astro:content";
// Define a `loader` and `schema` for each collection
const blog = defineCollection({
  loader: glob({ pattern: "**/[^_]*.mdx", base: "./src/content/blog" }),
  schema: z.object({
    title: z.string(),
    date: z.date(),
    updated: z.date().optional(),
    draft: z.boolean().optional().default(false),
    tags: z.array(z.string()).default([]),
    description: z.optional(z.string()),
    image: z.optional(z.string()),
    subtitle: z.optional(z.string()),
    hero: z.optional(z.string()),
    heroCaption: z.optional(z.string()),
    type: z.enum(["blog"]),
    static: z.optional(z.string()),
  }),
});

const guides = defineCollection({
  loader: glob({ pattern: "**/[^_]*.mdx", base: "./src/content/guides" }),
  schema: z.object({
    title: z.string(),
    date: z.date(),
    updated: z.date().optional(),
    tags: z.array(z.string()).default([]),
    description: z.optional(z.string()),
    type: z.enum(["guide", "cookbook"]),
    heat: z.enum(["molten", "cooling", "cast"]),
    facet: z.enum(["tutorial", "how-to", "reference", "explanation"]),
    image: z.optional(z.string()),
    subtitle: z.optional(z.string()),
    hero: z.optional(z.string()),
    heroCaption: z.optional(z.string()),
    draft: z.boolean().optional().default(false),
    static: z.optional(z.string()),
  }),
});

const lectures = defineCollection({
  loader: glob({ pattern: "**/[^_]*.md", base: "./src/content/lecture" }),
  schema: z.object({
    title: z.string(),
    date: z.date(),
    updated: z.date().optional(),
    image: z.optional(z.string()),
    subtitle: z.optional(z.string()),
    hero: z.optional(z.string()),
    heroCaption: z.optional(z.string()),
    type: z.enum(["lecture"]),
    tags: z.array(z.string()).default([]),
    draft: z.boolean().optional().default(false),
    static: z.optional(z.string()),
  }),
});

const snippets = defineCollection({
  loader: glob({ pattern: "**/[^_]*.mdx", base: "./src/content/snippets" }),
  schema: z.object({
    title: z.optional(z.string()),
    date: z.date(),
    updated: z.date().optional(),
    link: z.optional(z.string().url()),
    description: z.optional(z.string()),
    tags: z.array(z.string()).default([]),
    heat: z.optional(z.enum(["molten", "cooling", "cast"])),
    subtitle: z.optional(z.string()),
    hero: z.optional(z.string()),
    heroCaption: z.optional(z.string()),
    draft: z.boolean().optional().default(false),
    type: z.enum(["snippet"]),
    static: z.optional(z.string()),
  }),
});

// Export a single `collections` object to register your collection(s)
export const collections = { blog, guides, lectures, snippets };

export type CollectionKey = keyof typeof collections;

const canonicalPrefixes: Record<keyof typeof collections, string> = {
  blog: "/blog",
  guides: "/guide",
  lectures: "/lecture",
  snippets: "/snippets",
};

/** Builds the canonical path for a content entry from its collection and id. */
export function canonicalPath(
  post: CollectionEntry<keyof typeof collections>
) {
  return `${canonicalPrefixes[post.collection]}/${post.id}`;
}

/** Path of the listing page for a collection. */
export function collectionIndexPath(collection: keyof typeof collections) {
  return canonicalPrefixes[collection];
}

/** Path of a post's generated OG card, mirroring canonicalPath under /og/*.png. */
export function ogImagePath(post: CollectionEntry<keyof typeof collections>) {
  return `/og${canonicalPath(post)}.png`;
}

/** Fetches a collection, dropping drafts outside of dev (or the e2e build). */
export async function getPublishedCollection<
  C extends keyof typeof collections,
>(name: C) {
  const entries = await getCollection(name);
  const includeDrafts = import.meta.env.DEV || process.env.INCLUDE_DRAFTS === "1";
  return includeDrafts ? entries : entries.filter((post) => !post.data.draft);
}

/** Every published entry across all collections. */
export async function getAllContent() {
  const allContent = await Promise.all(
    Object.keys(collections).map((collection) =>
      getPublishedCollection(collection as keyof typeof collections)
    )
  );
  return allContent.flat();
}
