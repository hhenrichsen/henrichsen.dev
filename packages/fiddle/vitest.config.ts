import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    // build-vendor.test.ts shells out to a real vite build twice (~15s);
    // run it separately via `bun run test:vendor`.
    exclude: ["node_modules/**", "tests/build-vendor.test.ts"],
  },
});
