import { defineWorkersConfig } from "@cloudflare/vitest-pool-workers/config";

export default defineWorkersConfig({
  test: {
    globalSetup: ["./tests/setup/copyHeaders.ts"],
    poolOptions: {
      workers: {
        wrangler: { configPath: "./wrangler.test.jsonc" },
        // Fixture values, and they win over a developer's own `.dev.vars`.
        // The suite mocks GitHub and never reaches the network, so nothing
        // here is a credential.
        miniflare: {
          bindings: {
            GITHUB_CLIENT_ID: "test-client-id",
            GITHUB_CLIENT_SECRET: "test-client-secret",
            SESSION_SECRET: "test-session-secret",
            OWNER_SUBS: "github:1234",
          },
        },
      },
    },
  },
});
