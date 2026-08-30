import { describe, expect, it } from "vitest";
import { buildGardenShards, type GardenPage } from "../src/util/gardenShard";
import { externalKey, type GardenShard } from "../src/garden/shard";
import type { GraphEntry } from "../src/util/linkGraph";

function entry(overrides: Partial<GraphEntry> & Pick<GraphEntry, "href" | "body">): GraphEntry {
  return {
    title: "Building a New Site in May",
    type: "blog",
    date: new Date("2025-05-21T00:00:00Z"),
    ...overrides,
  };
}

function page(path: string, ...bodies: string[]): GardenPage {
  return { path, bodies };
}

/** The one shard `path` gets, parsed. Fails the test when it gets none. */
function shardOf(
  pages: GardenPage[],
  entries: GraphEntry[],
  metadata?: Parameters<typeof buildGardenShards>[2],
): GardenShard {
  const file = buildGardenShards(pages, entries, metadata).find((s) => s.page === pages[0].path);
  expect(file).toBeDefined();
  return JSON.parse(file!.body) as GardenShard;
}

const TARGET = entry({
  href: "/guide/garden-demo",
  title: "Garden Demo",
  type: "guide",
  date: new Date("2026-08-20T00:00:00Z"),
  body: "Second testbed.\n\n## Pruning\n\nCuts that remove growth.\n\n## Grafting\n\nA graft takes a cutting.\n",
});

describe("buildGardenShards — internal targets", () => {
  it("describes an entry a page links at, by its lead section", () => {
    const source = entry({ href: "/blog/2025/a", body: "See [[garden-demo]].\n" });
    const shard = shardOf([page("/blog/2025/a", source.body)], [source, TARGET]);
    expect(shard.entries["/guide/garden-demo"]).toMatchObject({
      title: "Garden Demo",
      card: { collection: "GUIDE", date: "2026.08.20", excerpt: "Second testbed." },
    });
  });

  it("carries only the sections the page links at, and no entry card", () => {
    const source = entry({ href: "/blog/2025/a", body: "See [[garden-demo#pruning]].\n" });
    const shard = shardOf([page("/blog/2025/a", source.body)], [source, TARGET]);
    const target = shard.entries["/guide/garden-demo"];
    expect(target.card).toBeUndefined();
    expect(Object.keys(target.headings)).toEqual(["pruning"]);
    expect(target.headings.pruning).toEqual({
      text: "Pruning",
      excerpt: "Cuts that remove growth.",
      meta: "H2 · 1 PARAGRAPH",
    });
  });

  it("falls back to the entry card for a fragment the entry has no heading for", () => {
    const source = entry({ href: "/blog/2025/a", body: "See [[garden-demo#gone]].\n" });
    const shard = shardOf([page("/blog/2025/a", source.body)], [source, TARGET]);
    expect(shard.entries["/guide/garden-demo"].card).toBeDefined();
    expect(shard.entries["/guide/garden-demo"].headings).toEqual({});
  });

  it("says nothing about an entry no link on the page points at", () => {
    const source = entry({ href: "/blog/2025/a", body: "Nothing linked here.\n" });
    const other = entry({ href: "/blog/2025/b", body: "See [[garden-demo]].\n" });
    const files = buildGardenShards(
      [page("/blog/2025/a", source.body), page("/blog/2025/b", other.body)],
      [source, other, TARGET],
    );
    expect(files.map((file) => file.page)).toEqual(["/blog/2025/b"]);
  });

  it("collects every body a page renders, so the snippet stream covers them all", () => {
    const one = entry({ href: "/snippets/one", body: "See [[garden-demo]].\n" });
    const two = entry({ href: "/snippets/two", body: "See [[garden-demo#pruning]].\n" });
    const shard = shardOf([page("/snippets", one.body, two.body)], [one, two, TARGET]);
    const target = shard.entries["/guide/garden-demo"];
    expect(target.card).toBeDefined();
    expect(Object.keys(target.headings)).toEqual(["pruning"]);
  });

  it("typesets every excerpt, so the card reads like the page does", () => {
    const target = entry({
      href: "/blog/2025/b",
      body: `You haven't used the "old" site -- yet.\n`,
    });
    const source = entry({ href: "/blog/2025/a", body: "See [[b]].\n" });
    const shard = shardOf([page("/blog/2025/a", source.body)], [source, target]);
    expect(shard.entries["/blog/2025/b"].card?.excerpt).toBe(
      "You haven’t used the “old” site – yet.",
    );
  });

  it("cuts a long lead at a word boundary and marks the cut", () => {
    const target = entry({ href: "/blog/2025/b", body: `${"word ".repeat(80)}\n` });
    const source = entry({ href: "/blog/2025/a", body: "See [[b]].\n" });
    const shard = shardOf([page("/blog/2025/a", source.body)], [source, target]);
    const excerpt = shard.entries["/blog/2025/b"].card?.excerpt ?? "";
    expect(excerpt.endsWith("…")).toBe(true);
    expect(excerpt.length).toBeLessThanOrEqual(191);
  });

  it("omits a reading time an entry is too short to have", () => {
    const target = entry({ href: "/blog/2025/b", body: "" });
    const source = entry({ href: "/blog/2025/a", body: "See [[b]].\n" });
    const shard = shardOf([page("/blog/2025/a", source.body)], [source, target]);
    expect(shard.entries["/blog/2025/b"].card?.readingTime).toBeUndefined();
  });
});

const QUOTE = [
  ':::transclude{src="https://jvns.ca/blog/a/" site="jvns.ca" author="Julia Evans" title="Debugging" retrieved="2026-08-14"}',
  "> Writing down what I *think* is true forces it out.",
  ":::",
].join("\n");

describe("buildGardenShards — external targets", () => {
  it("carries card data for a URL the corpus transcludes and the page links", () => {
    const source = entry({
      href: "/blog/2025/a",
      body: `${QUOTE}\n\nAnd a [link](https://jvns.ca/blog/a/#top) to it.\n`,
    });
    const shard = shardOf([page("/blog/2025/a", source.body)], [source]);
    expect(shard.external["https://jvns.ca/blog/a"]).toEqual({
      domain: "JVNS.CA",
      title: "Debugging",
      author: "Julia Evans",
      quote: "Writing down what I think is true forces it out.",
      retrieved: "2026.08.14",
    });
  });

  it("says nothing about a URL nothing quotes and nothing has been fetched for", () => {
    const source = entry({
      href: "/blog/2025/a",
      body: `${QUOTE}\n\n[The quote's source](https://jvns.ca/blog/a), and a [plain link](https://example.dev/nothing) nobody quotes.\n`,
    });
    const shard = shardOf([page("/blog/2025/a", source.body)], [source]);
    expect(Object.keys(shard.external)).toEqual(["https://jvns.ca/blog/a"]);
  });

  it("falls back to the URL's own host when no site is named", () => {
    const source = entry({
      href: "/blog/2025/a",
      body: ':::transclude{src="https://www.example.dev/a" retrieved="2026-01-02"}\n> Quoted.\n:::\n\n[Link](https://www.example.dev/a).\n',
    });
    const shard = shardOf([page("/blog/2025/a", source.body)], [source]);
    expect(shard.external["https://www.example.dev/a"].domain).toBe("EXAMPLE.DEV");
  });

  it("keeps the first description of a URL two pages both quote", () => {
    const first = entry({ href: "/blog/2025/a", body: `${QUOTE}\n\n[Link](https://jvns.ca/blog/a).\n` });
    const second = entry({
      href: "/blog/2025/b",
      body: ':::transclude{src="https://jvns.ca/blog/a/" title="Second take" retrieved="2026-08-20"}\n> Other.\n:::\n\n[Link](https://jvns.ca/blog/a).\n',
    });
    const shard = shardOf(
      [page("/blog/2025/b", second.body), page("/blog/2025/a", first.body)],
      [first, second],
    );
    expect(shard.external["https://jvns.ca/blog/a"].title).toBe("Debugging");
  });

  const cached = {
    "https://example.dev/nothing": {
      fetchedAt: "2026-08-29T00:00:00.000Z",
      ok: true,
      domain: "EXAMPLE.DEV",
      title: "Nothing in particular",
      description: "What the destination says about itself.",
    },
  };
  const linking = entry({
    href: "/blog/2025/a",
    body: `${QUOTE}\n\nA [plain link](https://example.dev/nothing) nobody quotes.\n`,
  });

  it("describes a link the corpus only links to, from the cache", () => {
    const shard = shardOf([page("/blog/2025/a", linking.body)], [linking], cached);
    expect(shard.external["https://example.dev/nothing"]).toEqual({
      domain: "EXAMPLE.DEV",
      title: "Nothing in particular",
      quote: "What the destination says about itself.",
      retrieved: "2026.08.29",
    });
  });

  it("leaves a quoted URL's own quote alone — this site's excerpt outranks the cache", () => {
    const source = entry({ href: "/blog/2025/a", body: `${QUOTE}\n\n[Link](https://jvns.ca/blog/a).\n` });
    const shard = shardOf([page("/blog/2025/a", source.body)], [source], {
      ...cached,
      "https://jvns.ca/blog/a": {
        fetchedAt: "2026-08-29T00:00:00.000Z",
        ok: true,
        domain: "JVNS.CA",
        title: "Fetched title",
        description: "Fetched description.",
      },
    });
    expect(shard.external["https://jvns.ca/blog/a"]).toMatchObject({
      title: "Debugging",
      quote: "Writing down what I think is true forces it out.",
    });
  });

  it("ignores a cache row this page does not link to", () => {
    const source = entry({ href: "/blog/2025/a", body: "Lead." });
    expect(buildGardenShards([page("/blog/2025/a", source.body)], [source], cached)).toEqual([]);
  });

  it("ignores a miss — a page that answered nothing gets no card", () => {
    const shard = buildGardenShards([page("/blog/2025/a", linking.body)], [linking], {
      "https://example.dev/nothing": { fetchedAt: "2026-08-29T00:00:00.000Z", ok: false },
    });
    expect(shard).toEqual([]);
  });
});

describe("buildGardenShards — content addressing", () => {
  const source = entry({ href: "/blog/2025/a", body: "See [[garden-demo]].\n" });
  const pages = [page("/blog/2025/a", source.body)];

  it("names a shard for its page and a hash of the bytes it serves", () => {
    const [file] = buildGardenShards(pages, [source, TARGET]);
    expect(file.url).toMatch(/^\/garden\/blog\/2025\/a-[0-9a-f]{16}\.json$/);
  });

  it("names the same shard for the same inputs, whatever order the links came in", () => {
    const forward = entry({ href: "/blog/2025/a", body: "See [[garden-demo]] and [[b]].\n" });
    const backward = entry({ href: "/blog/2025/a", body: "See [[b]] and [[garden-demo]].\n" });
    const other = entry({ href: "/blog/2025/b", body: "Another." });
    const name = (body: string) =>
      buildGardenShards([page("/blog/2025/a", body)], [forward, other, TARGET])[0].url;
    expect(name(forward.body)).toBe(name(backward.body));
  });

  it("names a different shard once a target it carries changes", () => {
    const [before] = buildGardenShards(pages, [source, TARGET]);
    const [after] = buildGardenShards(pages, [
      source,
      { ...TARGET, title: "Garden Demo, Revised" },
    ]);
    expect(after.url).not.toBe(before.url);
  });

  it("names each page's shard for that page, so a build's output reads back", () => {
    const other = entry({ href: "/blog/2025/b", body: "See [[garden-demo]].\n" });
    const files = buildGardenShards(
      [page("/blog/2025/a", source.body), page("/blog/2025/b", other.body)],
      [source, other, TARGET],
    );
    expect(files.map((file) => file.url)).toEqual([
      expect.stringMatching(/^\/garden\/blog\/2025\/a-/),
      expect.stringMatching(/^\/garden\/blog\/2025\/b-/),
    ]);
    expect(files[0].body).toBe(files[1].body);
  });
});

describe("externalKey", () => {
  it("keys a URL past a trailing slash and a fragment", () => {
    expect(externalKey("https://jvns.ca/blog/a/#top")).toBe("https://jvns.ca/blog/a");
    expect(externalKey("https://jvns.ca/blog/a")).toBe("https://jvns.ca/blog/a");
  });

  it("refuses anything that is not an http(s) URL", () => {
    expect(externalKey("mailto:someone@example.dev")).toBeUndefined();
    expect(externalKey("/blog/2025/a")).toBeUndefined();
  });
});
