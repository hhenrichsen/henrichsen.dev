import { FILTER_KEYS, type FilterKey } from "./query";
import type { SearchVocabulary } from "./vocabulary";

function isFilterKey(key: string): key is FilterKey {
  return (FILTER_KEYS as readonly string[]).includes(key);
}

// Shortest first, then alphabetical: the completion a reader is offered stays
// the same no matter what order the vocabulary was collected in.
function best<T extends string>(candidates: readonly T[], prefix: string): T | undefined {
  const lower = prefix.toLowerCase();
  return candidates
    .filter((candidate) => candidate.toLowerCase().startsWith(lower))
    .sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0))[0];
}

/**
 * The dim completion offered after the caret for the last word of `value`.
 * A bare word completes to a filter key plus that key's top-ranked value
 * (`hea` -> `t:cast`); a `key:` word completes the value alone. Empty when
 * nothing matches.
 */
export function ghostFor(value: string, vocabulary: SearchVocabulary): string {
  const word = value.slice(value.lastIndexOf(" ") + 1);
  if (word.length === 0) return "";

  const colon = word.indexOf(":");
  if (colon < 0) {
    const key = best(FILTER_KEYS, word);
    if (!key) return "";
    return `${key.slice(word.length)}:${best(vocabulary.values[key], "") ?? ""}`;
  }

  const key = word.slice(0, colon).toLowerCase();
  if (!isFilterKey(key)) return "";
  const prefix = word.slice(colon + 1);
  if (prefix.includes('"')) return "";
  const match = best(vocabulary.values[key], prefix);
  return match ? match.slice(prefix.length) : "";
}

/**
 * Backspace on an empty query leaves search; anywhere else it deletes a
 * character as usual. Taking a whole token off a non-empty query would make
 * an ordinary keystroke destroy text the reader can see.
 */
export function clearsSearch(value: string): boolean {
  return value.length === 0;
}
