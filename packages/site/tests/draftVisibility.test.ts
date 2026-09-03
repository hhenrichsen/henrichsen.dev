import { describe, expect, it } from "vitest";
import { resolveSection, resolveWikilink } from "../src/util/contentIndex";
import { buildGardenShards, type GardenPage } from "../src/util/gardenShard";
import { buildLinkGraph, type GraphEntry } from "../src/util/linkGraph";
import type { GardenShard } from "../src/garden/shard";

// A public reader resolves against the public corpus alone; a draft page
// resolves against everything. The two directions are the whole gate: a
// public page that could name a draft has already leaked it.

const DRAFT_SLUG = "held-back-guide";
const PUBLIC_SLUG = "motion-canvas-monorepo";

function entry(overrides: Partial<GraphEntry> & Pick<GraphEntry, "href" | "body">): GraphEntry {
  return {
    title: overrides.href.slice(overrides.href.lastIndexOf("/") + 1),
    type: overrides.href.split("/")[1],
    date: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

const DRAFT = entry({
  href: "/guide/garden-demo",
  title: "Garden Demo",
  draft: true,
  body: "A testbed.\n\n## Pruning\n\nCuts that remove growth.\n",
});

const PUBLIC = entry({ href: "/blog/2026/roots", title: "Roots", body: "Nothing here.\n" });

function page(path: string, body: string, visibility: GardenPage["visibility"]): GardenPage {
  return { path, bodies: [body], visibility };
}

function shardOf(pages: GardenPage[], entries: GraphEntry[]): GardenShard | undefined {
  const file = buildGardenShards(pages, entries).find((built) => built.page === pages[0].path);
  return file ? (JSON.parse(file.body) as GardenShard) : undefined;
}

describe("content index visibility", () => {
  it("resolves a draft slug for a draft page and not for a public one", () => {
    expect(resolveWikilink(DRAFT_SLUG, "all")).toEqual({
      href: "/guide/held-back-guide",
      title: "Held Back Guide",
    });
    expect(resolveWikilink(DRAFT_SLUG, "public")).toBeUndefined();
  });

  it("resolves a published slug for both", () => {
    expect(resolveWikilink(PUBLIC_SLUG, "public")).toEqual(resolveWikilink(PUBLIC_SLUG, "all"));
    expect(resolveWikilink(PUBLIC_SLUG, "public")).toBeDefined();
  });

  it("resolves a standalone page's slug", () => {
    expect(resolveWikilink("about", "public")).toEqual({ href: "/about", title: "About" });
  });

  it("pulls a draft's section into a draft page and nothing into a public one", () => {
    expect(resolveSection(DRAFT_SLUG, "Held Back Section", "all")).toBeDefined();
    expect(resolveSection(DRAFT_SLUG, "Held Back Section", "public")).toBeUndefined();
  });
});

describe("backlink direction", () => {
  it("gives a public entry no row for the draft that links it", () => {
    const draft = entry({ ...DRAFT, body: "Rooted in [[roots]] all along." });
    const all = [draft, PUBLIC];
    expect(buildLinkGraph(all).get(PUBLIC.href)).toHaveLength(1);
    expect(buildLinkGraph(all.filter((one) => !one.draft)).get(PUBLIC.href)).toBeUndefined();
  });
});

describe("garden shard visibility", () => {
  it("gives a public page no card for a draft it links", () => {
    const body = "See [[garden-demo]].\n";
    expect(shardOf([page("/blog/2026/roots", body, "public")], [DRAFT, PUBLIC])).toBeUndefined();
    expect(
      shardOf([page("/guide/other-draft", body, "all")], [DRAFT, PUBLIC])?.entries,
    ).toHaveProperty(DRAFT.href);
  });
});
