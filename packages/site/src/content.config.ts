// Dev-server gotcha, upstream and not ours: Astro persists the content layer
// by writing `.astro/data-store.json.tmp` and renaming it over the real file.
// A save that fires the watcher twice — routine on Windows — races those two
// renames, the second gets ENOENT, and the in-memory store is dropped. Every
// collection then reads as empty until the next clean sync, so `getStaticPaths`
// yields no paths and the entry 404s. Save the file again to recover.
// Recipes feel it worst because all of their content is frontmatter.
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
  RECIPE_TYPES,
  HEAT_VALUES,
  FACET_VALUES,
} from "./util/contentVocabulary";
import { listsDrafts, rendersDrafts } from "./util/draftMode";
import { CONTENT_DIR } from "./util/contentRoot";
import { resolveRecipe, type RawRecipe } from "./recipes/model";
// Define a `loader` and `schema` for each collection
const blog = defineCollection({
  loader: glob({ pattern: "**/[^_]*.mdx", base: `./${CONTENT_DIR}/blog` }),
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
  loader: glob({ pattern: "**/[^_]*.mdx", base: `./${CONTENT_DIR}/guides` }),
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
  loader: glob({ pattern: "**/[^_]*.md", base: `./${CONTENT_DIR}/lecture` }),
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
  loader: glob({ pattern: "**/[^_]*.mdx", base: `./${CONTENT_DIR}/snippets` }),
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
  loader: glob({ pattern: "**/[^_]*.mdx", base: `./${CONTENT_DIR}/enchiridion` }),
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

const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "must be a lowercase slug");

const partialRef = z.object({
  id: slug,
  grams: z.number().positive().optional(),
  customary: z.string().optional(),
  count: z.number().positive().optional(),
});

const ingredient = z.object({
  id: slug,
  name: z.string(),
  grams: z.number().positive().optional(),
  customary: z.string().optional(),
  /** How many of `unit`; `grams` may ride alongside as a second reading. */
  count: z.number().positive().optional(),
  unit: z.string().optional(),
  unitPlural: z.string().optional(),
  /** Unconvertible authored text: "to taste", "a splash". */
  amount: z.string().optional(),
  /** g/ml; falls back to src/recipes/densities.ts by name. */
  density: z.number().positive().optional(),
  prep: z.string().optional(),
  divided: z.boolean().optional().default(false),
});

const step = z.object({
  /** Slug naming the step's output; the column reads under this name. */
  id: slug,
  title: z.string().optional(),
  do: z.string(),
  uses: z.array(z.union([slug, partialRef])).min(1),
  /** Which end of its feasible window the step takes. */
  start: z.enum(["early", "late"]).optional(),
  /** The output is split across later steps, each naming its part. */
  divided: z.boolean().optional().default(false),
  time: z.string().optional(),
  temp: z.string().optional(),
  image: z.string().optional(),
});

const recipes = defineCollection({
  loader: glob({ pattern: "**/[^_]*.mdx", base: `./${CONTENT_DIR}/recipes` }),
  schema: z
    .object({
      title: z.string(),
      date: z.date(),
      updated: z.date().optional(),
      tags: z.array(z.string()).default([]),
      type: z.enum(RECIPE_TYPES),
      draft: z.boolean().optional().default(false),
      static: z.optional(z.string()),
      yield: z.optional(z.string()),
      /** The scaling basis; scaling is offered only when it is set. */
      serves: z.optional(z.number().int().positive()),
      subtitle: z.optional(z.string()),
      /** The finished dish: page hero, listing thumb. */
      image: z.optional(z.string()),
      heroCaption: z.optional(z.string()),
      ingredients: z.array(ingredient).min(1),
      steps: z.array(step).min(1),
    })
    // Conversion is part of the schema: a recipe whose units cannot be
    // resolved without guessing is rejected here, drafts included, rather
    // than reaching a page.
    .superRefine((data, ctx) => {
      try {
        resolveRecipe(data as RawRecipe, data.title);
      } catch (error) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }),
});

// The bio /about renders. One file, so the prose runs through the same
// markdown pipeline as every entry — wikilinks and typeset included.
const about = defineCollection({
  loader: glob({ pattern: "about.md", base: `./${CONTENT_DIR}` }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    updated: z.date(),
  }),
});

// The art on /about. Data only: a piece has no page of its own, so it needs
// no `type` and never reaches the routes, the feed, or the OG cards.
const gallery = defineCollection({
  loader: glob({ pattern: "**/[^_]*.yaml", base: `./${CONTENT_DIR}/gallery` }),
  schema: ({ image }) =>
    z.object({
      title: z.string(),
      date: z.date().optional(),
      medium: z.string().optional(),
      description: z.string().optional(),
      /** Source art, beside the entry; the build derives every size from it. */
      image: image(),
      draft: z.boolean().optional().default(false),
    }),
});

// Export a single `collections` object to register your collection(s)
export const collections = {
  blog,
  guides,
  lectures,
  snippets,
  enchiridion,
  recipes,
  about,
  gallery,
};

export type CollectionKey = keyof typeof collections;

/** The bio is one authored page, not a stream, so it carries no draft flag. */
export type DraftableCollection = Exclude<CollectionKey, "about">;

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
  recipes: "/recipes",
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
export async function getPublishedCollection<C extends DraftableCollection>(name: C) {
  const entries = await getCollection(name);
  return import.meta.env.DEV || listsDrafts()
    ? entries
    : entries.filter((post) => !post.data.draft);
}

/** Fetches a collection as the routes that emit pages see it. */
export async function getRenderableCollection<C extends DraftableCollection>(name: C) {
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
