import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    exclude: ["e2e/**", "e2e-draft/**", "e2e-sentry/**", "e2e-smoke/**", "node_modules/**"],
    // The tests that read the content index read the frozen corpus, for the
    // same reason the e2e suites do.
    env: { SITE_CONTENT_ROOT: "fixtures" },
  },
});
