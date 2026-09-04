import { defineConfig, devices } from "@playwright/test";

process.env.SITE_CONTENT_ROOT = "fixtures";

// The only build that carries a DSN, on its own port. The DSN points at a
// host the suite intercepts, so no test ever reaches Sentry.
export const SENTRY_DSN = "https://e2epublickey@sentry.invalid/1";
export const SENTRY_INGEST = "https://sentry.invalid/api/1/envelope/*";

export default defineConfig({
  testDir: "./e2e-sentry",
  fullyParallel: true,
  timeout: 30000,
  workers: 2,
  webServer: {
    command: "bun run build && bun run preview -- --port 4325",
    url: "http://localhost:4325",
    reuseExistingServer: !process.env.CI,
    timeout: 180000,
    env: { SITE_CONTENT_ROOT: "fixtures", PUBLIC_SENTRY_DSN: SENTRY_DSN },
  },
  use: {
    baseURL: "http://localhost:4325",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 900 } },
    },
  ],
});
