/**
 * The closed frontmatter vocabularies. The content schemas build their enums
 * from these, and the search overlay lists them as filter hints, so a hint can
 * never offer a value a schema would reject.
 */
export const COLLECTION_TYPES = {
  blog: ["blog"],
  guides: ["guide", "cookbook"],
  lectures: ["lecture"],
  snippets: ["snippet"],
  enchiridion: ["note"],
  recipes: ["recipe"],
} as const;

export const TYPE_VALUES = Object.values(COLLECTION_TYPES).flat();

/** Coolest last: how far a guide has settled. */
export const HEAT_VALUES = ["molten", "cooling", "cast"] as const;

export const FACET_VALUES = ["tutorial", "how-to", "reference", "explanation"] as const;
