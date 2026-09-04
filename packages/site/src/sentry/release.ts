/** Build-time only: read by astro.config.mjs and Sentry.astro's frontmatter. */

export const SENTRY_RELEASE =
  process.env.SENTRY_RELEASE ?? process.env.CF_PAGES_COMMIT_SHA ?? "local";

export const SENTRY_ENVIRONMENT = process.env.SENTRY_ENVIRONMENT ?? "production";
