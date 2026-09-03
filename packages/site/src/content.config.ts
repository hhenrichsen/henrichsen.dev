import { glob } from "astro/loaders";
// Import utilities from `astro:content`
import { z, defineCollection, getCollection } from "astro:content";
import type { CollectionEntry } from "astro:content";
import {
  BLOG_TYPES,
  GUIDE_TYPES,
  LECTURE_TYPES,
  SNIPPET_TYPES,
  ENCHIRIDION_TYPES,
  HEAT_VALUES,
  FACET_VALUES,
} from "./util/contentVocabulary";
import { listsDrafts, rendersDrafts } from "./util/draftMode";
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
    type: z.enum(BLOG_TYPES),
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
    type: z.enum(GUIDE_TYPES),
    heat: z.enum(HEAT_VALUES),
    facet: z.enum(FACET_VALUES),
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
    type: z.enum(LECTURE_TYPES),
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
    heat: z.optional(z.enum(HEAT_VALUES)),
    subtitle: z.optional(z.string()),
    hero: z.optional(z.string()),
    heroCaption: z.optional(z.string()),
    draft: z.boolean().optional().default(false),
    type: z.enum(SNIPPET_TYPES),
    static: z.optional(z.string()),
  }),
});

const enchiridion = defineCollection({
  loader: glob({ pattern: "**/[^_]*.mdx", base: "./src/content/enchiridion" }),
  schema: z.object({
    title: z.string(),
    date: z.date(),
    updated: z.date().optional(),
    tags: z.array(z.string()).default([]),
    type: z.enum(ENCHIRIDION_TYPES),
    draft: z.boolean().optional().default(false),
    static: z.optional(z.string()),
  }),
});

// Export a single `collections` object to register your collection(s)
export const collections = { blog, guides, lectures, snippets, enchiridion };

export type CollectionKey = keyof typeof collections;

/**
 * Collections whose entries each publish a page. The key set is what the
 * cross-collection helpers walk, so a data collection (gallery) never
 * reaches the routes, the feed, the sitemap, or the draft manifest.
 */
const canonicalPrefixes = {
  blog: "/blog",
  guides: "/guide",
  lectures: "/lecture",
  snippets: "/snippets",
  enchiridion: "/enchiridion",
} as const;

export type EntryCollection = keyof typeof canonicalPrefixes;

/** Builds the canonical path for a content entry from its collection and id. */
export function canonicalPath(post: CollectionEntry<EntryCollection>) {
  return `${canonicalPrefixes[post.collection]}/${post.id}`;
}

/** Path of the listing page for a collection. */
export function collectionIndexPath(collection: EntryCollection) {
  return canonicalPrefixes[collection];
}

/** Path of a post's generated OG card, mirroring canonicalPath under /og/*.png. */
export function ogImagePath(post: CollectionEntry<EntryCollection>) {
  return `/og${canonicalPath(post)}.png`;
}

/** Fetches a collection as the public listings, feeds, and counts see it. */
export async function getPublishedCollection<C extends CollectionKey>(name: C) {
  const entries = await getCollection(name);
  return import.meta.env.DEV || listsDrafts()
    ? entries
    : entries.filter((post) => !post.data.draft);
}

/** Fetches a collection as the routes that emit pages see it. */
export async function getRenderableCollection<C extends CollectionKey>(name: C) {
  const entries = await getCollection(name);
  return import.meta.env.DEV || rendersDrafts()
    ? entries
    : entries.filter((post) => !post.data.draft);
}

async function everything(
  fetch: (name: EntryCollection) => Promise<CollectionEntry<EntryCollection>[]>
) {
  const all = await Promise.all(
    Object.keys(canonicalPrefixes).map((collection) =>
      fetch(collection as EntryCollection)
    )
  );
  return all.flat();
}

/** Every published entry across all collections. */
export async function getAllContent() {
  return everything(getPublishedCollection);
}

/** Every entry this build emits a page for, drafts included when it serves them. */
export async function getRenderableContent() {
  return everything(getRenderableCollection);
}
