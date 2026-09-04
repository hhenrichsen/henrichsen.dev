// Which corpus this build reads. Two roots, read once from the environment:
//
//   (default)                 src/content — the published site
//   SITE_CONTENT_ROOT=fixtures  src/fixtures/content — the frozen e2e corpus
//
// Each root's content-layer store is split again by command, giving four
// cache directories under node_modules (all ignored with it):
//
//   .astro                 astro dev, real content
//   .astro-build           astro build / check / preview, real content
//   .astro-fixtures        astro dev, fixture corpus
//   .astro-fixtures-build  astro build / check / preview, fixture corpus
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

// `astro dev` serves; every other command (build, check, preview) does not.
// Read from argv because `cacheDir` is static config, resolved before any
// hook that reports the command.
function serving(): boolean {
  return process.argv.slice(2).find((arg) => !arg.startsWith("-")) === "dev";
}

// The content layer persists its store under the cache directory. One store
// per root AND per command: alternating roots would carry one corpus's
// entries into the other's sync, and a build sharing the dev server's store
// rewrites it underneath the running server, whose next collection read then
// fails with UnknownContentCollectionError.
export const CACHE_DIR = `./node_modules/.astro${ROOT === "fixtures" ? "-fixtures" : ""}${
  serving() ? "" : "-build"
}`;

export function contentRoot(): ContentRoot {
  return ROOT;
}

export function usesFixtureContent(): boolean {
  return ROOT === "fixtures";
}
