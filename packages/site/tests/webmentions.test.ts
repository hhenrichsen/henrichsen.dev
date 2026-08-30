import { describe, expect, it } from "vitest";
import {
  MENTION_CHARS,
  normalizeWebmentions,
  stripMarkup,
} from "../src/util/external/webmentions";

// Recorded webmention.io shapes, not live calls: one webmention a site sent
// itself, one Bridgy backfed out of Mastodon, and the ways a feed goes wrong.

const SITE = "https://henrichsen.dev";

const direct = {
  type: "entry",
  author: { type: "card", name: "Xe", url: "https://xeiaso.net/" },
  url: "https://xeiaso.net/notes/2026/site-rebuild/",
  published: "2026-07-30T09:14:00+00:00",
  "wm-received": "2026-07-30T09:20:11Z",
  "wm-id": 1701,
  "wm-source": "https://xeiaso.net/notes/2026/site-rebuild/",
  "wm-target": "https://henrichsen.dev/blog/2025/building-a-new-site-in-may/",
  "wm-property": "mention-of",
  "wm-private": false,
  content: { text: "A good tour of what Expressive Code buys you.", html: "<p>A good tour.</p>" },
};

const bridgy = {
  type: "entry",
  author: { type: "card", name: "Laine", url: "https://hachyderm.io/@laine" },
  url: "https://hachyderm.io/@laine/113344556677",
  published: "2026-08-02T18:02:00+00:00",
  "wm-id": 1702,
  "wm-source": "https://brid.gy/comment/mastodon/henrichsen/113344/998877",
  "wm-target": "https://henrichsen.dev/blog/2025/building-a-new-site-in-may",
  "wm-property": "in-reply-to",
  content: { html: "<p>The seam rail is the first <b>table of contents</b> I've used.</p>" },
};

const TARGET = "/blog/2025/building-a-new-site-in-may";

describe("normalizeWebmentions", () => {
  it("reads a webmention as the plate renders it", () => {
    const targets = normalizeWebmentions([direct], { site: SITE });
    expect(targets[TARGET]).toEqual([
      {
        source: "https://xeiaso.net/notes/2026/site-rebuild/",
        label: "XEIASO.NET",
        color: expect.any(String),
        date: "2026.07.30",
        kind: "MENTION",
        text: "A good tour of what Expressive Code buys you.",
      },
    ]);
  });

  it("names the silo a Bridgy-relayed mention came from, and the handle that wrote it", () => {
    const [mention] = normalizeWebmentions([bridgy], { site: SITE })[TARGET];
    expect(mention.label).toBe("HACHYDERM.IO/@LAINE");
    expect(mention.kind).toBe("VIA BRIDGY · MASTODON");
  });

  it("takes remote HTML as text, typeset the way the page reads", () => {
    const [mention] = normalizeWebmentions([bridgy], { site: SITE })[TARGET];
    expect(mention.text).toBe("The seam rail is the first table of contents I’ve used.");
  });

  it("gives one source one colour, and different sources different ones", () => {
    const targets = normalizeWebmentions([direct, bridgy], { site: SITE });
    const again = normalizeWebmentions([direct], { site: SITE });
    expect(targets[TARGET][0].color).not.toBe(targets[TARGET][1].color);
    expect(again[TARGET][0].color).toBe(
      targets[TARGET].find((m) => m.label === "XEIASO.NET")!.color,
    );
  });

  it("puts the newest mention of a page first", () => {
    const targets = normalizeWebmentions([direct, bridgy], { site: SITE });
    expect(targets[TARGET].map((m) => m.date)).toEqual(["2026.08.02", "2026.07.30"]);
  });

  it("keeps one row for a source that mentioned the same page twice", () => {
    const older = { ...direct, "wm-id": 1703, published: "2026-06-01T00:00:00Z" };
    const targets = normalizeWebmentions([direct, older], { site: SITE });
    expect(targets[TARGET]).toHaveLength(1);
    expect(targets[TARGET][0].date).toBe("2026.07.30");
  });

  it("drops a mention with nothing written on it — a like has no plate", () => {
    const like = { ...direct, "wm-property": "like-of", content: undefined };
    expect(normalizeWebmentions([like], { site: SITE })).toEqual({});
  });

  it("drops a private mention", () => {
    expect(normalizeWebmentions([{ ...direct, "wm-private": true }], { site: SITE })).toEqual({});
  });

  it("drops a mention of somewhere else entirely", () => {
    const elsewhere = { ...direct, "wm-target": "https://example.dev/whatever" };
    expect(normalizeWebmentions([elsewhere], { site: SITE })).toEqual({});
  });

  it("warns about a shape it cannot read instead of throwing", () => {
    const warnings: string[] = [];
    const targets = normalizeWebmentions(["not an entry", { type: "entry" }, direct], {
      site: SITE,
      warn: (message) => warnings.push(message),
    });
    expect(warnings).toHaveLength(2);
    expect(targets[TARGET]).toHaveLength(1);
  });

  it("treats a feed with no children as empty, and says so", () => {
    const warnings: string[] = [];
    expect(
      normalizeWebmentions(undefined, { site: SITE, warn: (m) => warnings.push(m) }),
    ).toEqual({});
    expect(warnings).toHaveLength(1);
  });

  it("cuts a long comment at a word boundary and marks the cut", () => {
    const long = { ...direct, content: { text: "word ".repeat(200) } };
    const [mention] = normalizeWebmentions([long], { site: SITE })[TARGET];
    expect(mention.text.endsWith("…")).toBe(true);
    expect(mention.text.length).toBeLessThanOrEqual(MENTION_CHARS + 1);
  });
});

describe("stripMarkup", () => {
  it("keeps the text and drops everything that could execute or style", () => {
    expect(stripMarkup('<script>alert(1)</script><p>Hi <a href="#">there</a></p>')).toBe(
      "Hi there",
    );
  });

  it("decodes the entities remote HTML arrives with", () => {
    expect(stripMarkup("R&amp;D &lt;tag&gt; &#8212; done")).toBe("R&D <tag> — done");
  });
});
