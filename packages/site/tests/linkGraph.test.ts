import { describe, it, expect } from "vitest";
import { buildLinkGraph, type GraphEntry } from "../src/util/linkGraph";
import { slugAliases } from "../src/util/contentIndex";

function entry(href: string, body: string, date = "2026-01-01"): GraphEntry {
  return {
    href,
    title: href.slice(href.lastIndexOf("/") + 1),
    type: href.split("/")[1],
    date: new Date(`${date}T00:00:00Z`),
    body,
  };
}

const TARGET = "/blog/2026/roots";

describe("buildLinkGraph", () => {
  it("records an edge under the href the link points at, with the quoted sentence", () => {
    const graph = buildLinkGraph([
      entry("/guide/grafting", "Cuttings first. The rest is in [[roots]] and it holds."),
      entry(TARGET, "Nothing here."),
    ]);
    expect(graph.get(TARGET)).toEqual([
      expect.objectContaining({
        sourceHref: "/guide/grafting",
        sourceType: "guide",
        quote: { before: "The rest is in", link: "roots", after: "and it holds." },
      }),
    ]);
  });

  it("names a top-level page by its one segment", () => {
    expect([...slugAliases("/about")]).toEqual(["about"]);
  });

  it("resolves the full id, the basename, and the route-qualified forms alike", () => {
    for (const slug of ["2026/roots", "roots", "blog/roots", "blog/2026/roots"]) {
      const graph = buildLinkGraph([entry("/guide/g", `A [[${slug}]] b.`), entry(TARGET, "")]);
      expect(graph.get(TARGET), slug).toHaveLength(1);
    }
  });

  it("gives one row per source however many times it links", () => {
    const graph = buildLinkGraph([
      entry("/guide/grafting", "One [[roots]]. Two [[roots]]. Three [[roots]]."),
      entry(TARGET, ""),
    ]);
    expect(graph.get(TARGET)).toHaveLength(1);
  });

  it("quotes a link in prose over an embed on its own line", () => {
    const graph = buildLinkGraph([
      entry("/guide/grafting", "![[roots]]\n\nThe reasoning lives in [[roots]] instead."),
      entry(TARGET, ""),
    ]);
    expect(graph.get(TARGET)?.[0].quote).toEqual({
      before: "The reasoning lives in",
      link: "roots",
      after: "instead.",
    });
  });

  it("keeps an embed as the edge when it is the only mention", () => {
    const graph = buildLinkGraph([entry("/guide/grafting", "![[roots]]"), entry(TARGET, "")]);
    expect(graph.get(TARGET)).toHaveLength(1);
  });

  it("drops a self-link and a link nothing answers to", () => {
    const graph = buildLinkGraph([entry(TARGET, "See [[roots]] and [[nowhere]].")]);
    expect(graph.size).toBe(0);
  });

  it("resolves nothing for a shorthand two entries both answer to", () => {
    const graph = buildLinkGraph([
      entry("/guide/g", "A [[roots]] b."),
      entry("/blog/2026/roots", ""),
      entry("/guide/2025/roots", ""),
    ]);
    expect(graph.size).toBe(0);
  });

  it("ignores wikilinks inside code and Obsidian attachment embeds", () => {
    const graph = buildLinkGraph([
      entry("/guide/g", "```md\n[[roots]]\n```\n\n`[[roots]]` ![[roots.png]]"),
      entry(TARGET, ""),
    ]);
    expect(graph.size).toBe(0);
  });

  it("carries the heading a link aimed at", () => {
    const graph = buildLinkGraph([
      entry("/guide/g", "See [[roots#Deep Water]]."),
      entry(TARGET, ""),
    ]);
    expect(graph.get(TARGET)?.[0]).toMatchObject({
      heading: "Deep Water",
      quote: { link: "§ Deep Water" },
    });
  });

  it("orders rows newest first", () => {
    const graph = buildLinkGraph([
      entry("/guide/old", "A [[roots]] b.", "2026-01-01"),
      entry("/guide/new", "A [[roots]] b.", "2026-06-01"),
      entry(TARGET, ""),
    ]);
    expect(graph.get(TARGET)?.map((row) => row.sourceHref)).toEqual([
      "/guide/new",
      "/guide/old",
    ]);
  });
});
