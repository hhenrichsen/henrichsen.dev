import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

// This suite builds the fixture corpus with no draft mode set, so its draft
// entries are excluded and nothing is gated. The file still ships, because
// the Worker reads a missing manifest as the wrong build and denies every
// request.

const MANIFEST = fileURLToPath(new URL("../dist-fixtures/draft-manifest.json", import.meta.url));

test("a build with nothing to gate still ships the empty manifest", () => {
  expect(JSON.parse(readFileSync(MANIFEST, "utf8"))).toEqual({
    version: 1,
    mode: "exclude",
    drafts: {},
  });
});
