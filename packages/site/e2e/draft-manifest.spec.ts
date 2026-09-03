import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

// This suite builds with INCLUDE_DRAFTS=1: drafts are ordinary content, so
// nothing is gated. The file still ships, because the Worker reads a missing
// manifest as the wrong build and denies every request.

const MANIFEST = fileURLToPath(new URL("../dist/draft-manifest.json", import.meta.url));

test("a build with nothing to gate still ships the empty manifest", () => {
  expect(JSON.parse(readFileSync(MANIFEST, "utf8"))).toEqual({ version: 1, drafts: {} });
});
