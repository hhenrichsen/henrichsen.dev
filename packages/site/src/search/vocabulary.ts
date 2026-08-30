import { FACET_VALUES, HEAT_VALUES, TYPE_VALUES } from "../util/contentVocabulary";
import type { FilterKey } from "./query";

/** Frontmatter fields the vocabulary reads. */
export interface VocabularyEntry {
  tags?: unknown;
  draft?: unknown;
  date?: unknown;
  updated?: unknown;
}

export interface SearchVocabulary {
  /** Accepted values per filter key, in display order. */
  values: Record<FilterKey, string[]>;
  documents: number;
  /** Newest entry date, `YYYY.MM.DD`; empty when there is no content. */
  indexDate: string;
}

function asDate(value: unknown): Date | undefined {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : value;
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

// UTC throughout: frontmatter dates are calendar days, and reading them back
// in the builder's local zone would slide the stamp by a day.
function formatIndexDate(date: Date): string {
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${date.getUTCFullYear()}.${month}.${day}`;
}

function tagsOf(entry: VocabularyEntry): string[] {
  return Array.isArray(entry.tags) ? entry.tags.filter((tag) => typeof tag === "string") : [];
}

/**
 * The filter vocabulary and index stamp the search overlay reports. Closed
 * vocabularies come from the schemas; tags and the index stamp come from the
 * entries the build actually publishes.
 */
export function buildVocabulary(
  entries: readonly VocabularyEntry[],
  includeDrafts: boolean,
): SearchVocabulary {
  const published = entries.filter((entry) => includeDrafts || entry.draft !== true);
  const tags = new Set<string>();
  let newest: Date | undefined;
  for (const entry of published) {
    for (const tag of tagsOf(entry)) tags.add(tag);
    const date = asDate(entry.updated) ?? asDate(entry.date);
    if (date && (!newest || date > newest)) newest = date;
  }
  return {
    values: {
      type: [...TYPE_VALUES],
      heat: [...HEAT_VALUES],
      facet: [...FACET_VALUES],
      tag: [...tags].sort(),
    },
    documents: published.length,
    indexDate: newest ? formatIndexDate(newest) : "",
  };
}
