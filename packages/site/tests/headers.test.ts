import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// public/_headers is the deployed cache policy, and nothing in a Playwright
// run reads it — the preview server serves its own headers. So the rules
// that make content-addressed output cacheable are asserted here.

const headers = readFileSync(fileURLToPath(new URL("../public/_headers", import.meta.url)), "utf8");

/** The directives `path`'s rule block sets, in file order. */
function rulesFor(path: string): string[] {
  const lines = headers.split(/\r?\n/);
  const start = lines.indexOf(path);
  if (start === -1) return [];
  const rules: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith(" ") && !line.startsWith("\t")) break;
    rules.push(line.trim());
  }
  return rules;
}

describe("public/_headers", () => {
  it("serves the garden shards immutable, the way hashed assets are served", () => {
    expect(rulesFor("/garden/*")).toContain("Cache-Control: public, max-age=31536000, immutable");
    expect(rulesFor("/_astro/*")).toEqual(rulesFor("/garden/*"));
  });

  it("says nothing about a site-wide garden manifest, since there is none", () => {
    expect(headers).not.toContain("/garden/manifest.json");
  });
});
