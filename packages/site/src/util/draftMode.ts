// How a build treats `draft: true` entries. Three modes, read once from the
// environment:
//
//   exclude  (default)      drafts are not built at all
//   INCLUDE_DRAFTS=1        drafts are ordinary content everywhere
//   DRAFT_SERVE=1           drafts render at their real URLs, and every
//                           public surface resolves as if they do not exist
//
// Dev is `exclude` here; content.config.ts and the external store add
// `import.meta.env.DEV` on top, which this module cannot read.

export type DraftMode = "exclude" | "include" | "serve";

/** Which entries a consumer of the content graph may see. */
export type Visibility = "public" | "all";

const MODE: DraftMode =
  process.env.DRAFT_SERVE === "1"
    ? "serve"
    : process.env.INCLUDE_DRAFTS === "1"
      ? "include"
      : "exclude";

export function draftMode(): DraftMode {
  return MODE;
}

/** Drafts render at their real URLs. */
export function rendersDrafts(): boolean {
  return MODE !== "exclude";
}

/** Drafts appear on listings, feeds, the sitemap, the index, and counts. */
export function listsDrafts(): boolean {
  return MODE === "include";
}

/** Public surfaces must not reveal that a draft exists. */
export function gatesDrafts(): boolean {
  return MODE === "serve";
}

/** What a page of this kind resolves links, embeds, and cards against. */
export function visibilityOf(draft: boolean): Visibility {
  return gatesDrafts() && !draft ? "public" : "all";
}
