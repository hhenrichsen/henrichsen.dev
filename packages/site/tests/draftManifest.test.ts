import { describe, expect, it } from "vitest";
import { buildDraftManifest, type DraftPage } from "../src/util/draftManifest";
import { resolveRoutes, type GraphEntry } from "../src/util/linkGraph";

const A = "/guide/draft-a";
const B = "/guide/draft-b";
const C = "/guide/draft-c";
const PUBLIC = "/blog/2026/roots";

function graphEntry(href: string): GraphEntry {
  return {
    href,
    title: href.slice(href.lastIndexOf("/") + 1),
    type: href.split("/")[1],
    date: new Date("2026-01-01T00:00:00Z"),
    body: "",
  };
}

const ROUTES = resolveRoutes([A, B, C, PUBLIC].map(graphEntry));

function draft(path: string, body: string, ...assets: string[]): DraftPage {
  return { path, body, assets };
}

describe("buildDraftManifest", () => {
  it("carries a draft's own assets, the drafts it embeds AND theirs, never the public page", () => {
    const manifest = buildDraftManifest(
      [
        draft(A, "Lead.\n\n![[draft-b]]\n\n![[roots]]\n\nSee [[draft-c]].\n", `/og${A}.png`),
        draft(B, "Second.\n", `/og${B}.png`),
        draft(C, "Third.\n", `/og${C}.png`),
      ],
      ROUTES,
      "serve",
    );
    expect(manifest.version).toBe(1);
    expect(manifest.mode).toBe("serve");
    // A's list is the whole closure: its own card, the draft it embeds, and
    // that draft's card — so the Worker serves it without walking anything.
    expect(manifest.drafts[A].assets).toEqual([`/og${A}.png`, B, `/og${B}.png`]);
    expect(manifest.drafts[B].assets).toEqual([`/og${B}.png`]);
  });

  it("follows the embed chain, and a cycle terminates", () => {
    const manifest = buildDraftManifest(
      [
        draft(A, "![[draft-b]]\n"),
        draft(B, "![[draft-c]]\n"),
        draft(C, "![[draft-a]]\n"),
      ],
      ROUTES,
      "serve",
    );
    expect(manifest.drafts[A].assets).toEqual([B, C]);
    expect(manifest.drafts[C].assets).toEqual([A, B]);
  });

  it("lists a draft's deck, card, and shard in the order it was given them", () => {
    const manifest = buildDraftManifest(
      [draft(A, "Nothing linked.\n", `${A}/slides`, `/og${A}.png`, `/garden${A}-abc.json`)],
      ROUTES,
      "serve",
    );
    expect(manifest.drafts[A].assets).toEqual([
      `${A}/slides`,
      `/og${A}.png`,
      `/garden${A}-abc.json`,
    ]);
  });
});
