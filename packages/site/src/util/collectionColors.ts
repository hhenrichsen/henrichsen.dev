/**
 * Maps a `frontmatter.type` value to the semantic CSS color variable (from
 * catppuccin.css) its type chip renders in. Shared between the search
 * overlay's result rows and, eventually, index-page type chips — one map so
 * the color choice never drifts between the two.
 */
export const collectionColorVar: Record<string, string> = {
  guide: "green",
  cookbook: "green",
  snippet: "mauve",
  lecture: "blue",
  blog: "peach",
};
