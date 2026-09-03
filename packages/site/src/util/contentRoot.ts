// Which corpus this build reads. Two roots, read once from the environment:
//
//   (default)                 src/content — the published site
//   SITE_CONTENT_ROOT=fixtures  src/fixtures/content — the frozen e2e corpus
//
// The fixture root exists so the e2e suites assert exact counts against
// content that never moves. Authoring in src/content cannot break them, and a
// fixture build writes to its own outDir so it can never be published.

export type ContentRoot = "content" | "fixtures";

const ROOT: ContentRoot = process.env.SITE_CONTENT_ROOT === "fixtures" ? "fixtures" : "content";

/** Repo-relative directory holding this build's collections. */
export const CONTENT_DIR = ROOT === "fixtures" ? "src/fixtures/content" : "src/content";

/** Build output directory, kept apart so a fixture build is never deployable. */
export const OUT_DIR = ROOT === "fixtures" ? "dist-fixtures" : "dist";

// The content layer persists its store under the cache directory. One store
// per root: alternating builds would otherwise carry one corpus's entries
// into the other's sync.
export const CACHE_DIR =
  ROOT === "fixtures" ? "./node_modules/.astro-fixtures" : "./node_modules/.astro";

export function contentRoot(): ContentRoot {
  return ROOT;
}

export function usesFixtureContent(): boolean {
  return ROOT === "fixtures";
}
