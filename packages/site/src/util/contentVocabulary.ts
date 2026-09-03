/**
 * The closed frontmatter vocabularies. The content schemas build their enums
 * from these, and the search overlay lists them as filter hints, so a hint can
 * never offer a value a schema would reject.
 */
export const BLOG_TYPES = ["blog"] as const;
export const GUIDE_TYPES = ["guide", "cookbook"] as const;
export const LECTURE_TYPES = ["lecture"] as const;
export const SNIPPET_TYPES = ["snippet"] as const;
export const ENCHIRIDION_TYPES = ["note"] as const;
export const RECIPE_TYPES = ["recipe"] as const;

export const TYPE_VALUES = [
  ...BLOG_TYPES,
  ...GUIDE_TYPES,
  ...LECTURE_TYPES,
  ...SNIPPET_TYPES,
  ...ENCHIRIDION_TYPES,
  ...RECIPE_TYPES,
];

/** Coolest last: how far a guide has settled. */
export const HEAT_VALUES = ["molten", "cooling", "cast"] as const;

export const FACET_VALUES = ["tutorial", "how-to", "reference", "explanation"] as const;
