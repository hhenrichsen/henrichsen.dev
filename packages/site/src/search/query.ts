const FILTER_KEYS = ["type", "tag", "heat", "facet"] as const;
type FilterKey = (typeof FILTER_KEYS)[number];

// A token only counts at a word boundary (start or whitespace) and must end
// cleanly (end or whitespace): `docs/type:guide` and unmatched quotes stay in
// the text query instead of being half-consumed as filters.
const TOKEN_PATTERN = /(^|\s)([A-Za-z]+):(?:"([^"]*)"|([^\s"]+))(?=\s|$)/g;

export interface ParsedSearchQuery {
  query: string;
  filters: Partial<Record<FilterKey, string[]>>;
}

function isFilterKey(key: string): key is FilterKey {
  return (FILTER_KEYS as readonly string[]).includes(key);
}

/**
 * Splits a search box string into free text and pagefind filters.
 * `key:value` tokens for known keys (type, tag, heat, facet) are pulled out
 * into `filters`; repeated keys accumulate multiple values. `key:"quoted
 * value"` allows spaces inside a value. Unknown keys (e.g. `author:jane`)
 * are left untouched in `query` since pagefind has no such filter.
 */
export function parseSearchQuery(input: string): ParsedSearchQuery {
  const filters: Partial<Record<FilterKey, string[]>> = {};

  const query = input
    .replace(
      TOKEN_PATTERN,
      (full, lead: string, rawKey: string, quoted?: string, unquoted?: string) => {
        const key = rawKey.toLowerCase();
        if (!isFilterKey(key)) return full;
        const value = quoted ?? unquoted ?? "";
        if (value.length === 0) return full;
        (filters[key] ??= []).push(value);
        return lead;
      },
    )
    .replace(/\s+/g, " ")
    .trim();

  return { query, filters };
}
