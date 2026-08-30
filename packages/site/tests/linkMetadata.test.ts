import { describe, expect, it } from "vitest";
import {
  DESCRIPTION_CHARS,
  isStale,
  parsePageMetadata,
  planRefresh,
} from "../src/util/external/linkMetadata";

const NOW = new Date("2026-08-29T00:00:00Z");
const URL_ = "https://www.jvns.ca/blog/2021/06/08/reasons/";

function page(head: string): string {
  return `<!doctype html><html><head>${head}</head><body><p>Body.</p></body></html>`;
}

describe("parsePageMetadata", () => {
  it("prefers what the page wrote for exactly this purpose", () => {
    const entry = parsePageMetadata(
      page(
        `<title>Fallback title</title>` +
          `<meta property="og:title" content="Some reasons to work on velocity">` +
          `<meta property="og:description" content="Why the bug is in your head.">` +
          `<meta property="og:site_name" content="Julia Evans">`,
      ),
      URL_,
      NOW,
    );
    expect(entry).toEqual({
      fetchedAt: NOW.toISOString(),
      ok: true,
      domain: "JVNS.CA",
      title: "Some reasons to work on velocity",
      description: "Why the bug is in your head.",
      siteName: "Julia Evans",
    });
  });

  it("falls back to the document's own title and description", () => {
    const entry = parsePageMetadata(
      page(`<title>Plain title</title><meta name="description" content="Plain description.">`),
      URL_,
      NOW,
    );
    expect(entry.title).toBe("Plain title");
    expect(entry.description).toBe("Plain description.");
  });

  it("typesets and strips what it takes, so the card reads like the site does", () => {
    const entry = parsePageMetadata(
      page(`<title>Julia&#39;s "notes" -- and <b>more</b></title>`),
      URL_,
      NOW,
    );
    expect(entry.title).toBe("Julia’s “notes” – and more");
  });

  it("cuts a long description at a word boundary and marks the cut", () => {
    const entry = parsePageMetadata(
      page(`<meta property="og:description" content="${"word ".repeat(120)}">`),
      URL_,
      NOW,
    );
    expect(entry.description!.endsWith("…")).toBe(true);
    expect(entry.description!.length).toBeLessThanOrEqual(DESCRIPTION_CHARS + 1);
  });

  it("records a page with nothing to say as a miss, so it gets no card", () => {
    expect(parsePageMetadata(page(""), URL_, NOW)).toEqual({
      fetchedAt: NOW.toISOString(),
      ok: false,
    });
  });
});

const at = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000).toISOString();

describe("planRefresh", () => {
  const urls = new Map([
    ["https://a.dev/x", "https://a.dev/x"],
    ["https://b.dev/y", "https://b.dev/y/"],
  ]);

  it("keeps a fresh row, asks again about a stale one, and asks about a new one", () => {
    const plan = planRefresh(
      urls,
      {
        "https://a.dev/x": { fetchedAt: at(2), ok: true, domain: "A.DEV", title: "Kept" },
      },
      NOW,
    );
    expect(Object.keys(plan.keep)).toEqual(["https://a.dev/x"]);
    expect([...plan.refetch]).toEqual([["https://b.dev/y", "https://b.dev/y/"]]);
  });

  it("drops a row for a URL the corpus no longer links to", () => {
    const plan = planRefresh(urls, { "https://gone.dev/z": { fetchedAt: at(1), ok: true } }, NOW);
    expect(plan.pruned).toBe(1);
    expect(plan.keep["https://gone.dev/z"]).toBeUndefined();
  });
});

describe("isStale", () => {

  it("holds a hit for a month and a miss for a week", () => {
    expect(isStale({ fetchedAt: at(20), ok: true }, NOW)).toBe(false);
    expect(isStale({ fetchedAt: at(40), ok: true }, NOW)).toBe(true);
    expect(isStale({ fetchedAt: at(3), ok: false }, NOW)).toBe(false);
    expect(isStale({ fetchedAt: at(10), ok: false }, NOW)).toBe(true);
  });

  it("refetches a row whose date it cannot read", () => {
    expect(isStale({ fetchedAt: "whenever", ok: true }, NOW)).toBe(true);
  });
});
