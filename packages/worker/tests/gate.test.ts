import { describe, expect, it } from "vitest";
import {
  COOKIE_NAME,
  MAX_KEYS,
  canaryPath,
  closureOf,
  cookieWith,
  gatedPaths,
  keysFromCookie,
  normalizePath,
  type DraftManifest,
} from "../src/gate";

// As the build writes it: each draft's list is already the flattened closure
// (see site/src/util/draftManifest.ts), so the demo post carries the embedded
// guide's assets too.
const manifest: DraftManifest = {
  version: 1,
  drafts: {
    "/blog/2026/code-frames-demo": {
      assets: [
        "/og/blog/2026/code-frames-demo.png",
        "/guide/garden-demo",
        "/og/guide/garden-demo.png",
        "/garden/guide/garden-demo-be03e40dce6697b6.json",
      ],
    },
    "/guide/garden-demo": {
      assets: ["/og/guide/garden-demo.png", "/garden/guide/garden-demo-be03e40dce6697b6.json"],
    },
    "/lecture/demo/deck": { assets: ["/lecture/demo/deck/slides", "/og/lecture/demo/deck.png"] },
  },
};

const uuid = (n: number): string => `0000000${n}-0000-4000-8000-000000000000`;

describe("normalizePath", () => {
  it("gives /x, /x.html and /x/ one identity", () => {
    expect(normalizePath("/guide/garden-demo")).toBe("/guide/garden-demo");
    expect(normalizePath("/guide/garden-demo.html")).toBe("/guide/garden-demo");
    expect(normalizePath("/guide/garden-demo/")).toBe("/guide/garden-demo");
  });

  it("decodes and resolves the path before it compares", () => {
    expect(normalizePath("/guide/garden%2Ddemo")).toBe("/guide/garden-demo");
    expect(normalizePath("/blog/2026/../../guide/garden-demo")).toBe("/guide/garden-demo");
    expect(normalizePath("//guide///garden-demo")).toBe("/guide/garden-demo");
  });

  it("keeps an asset's real filename", () => {
    expect(normalizePath("/og/guide/garden-demo.png")).toBe("/og/guide/garden-demo.png");
  });

  it("gives malformed encoding no identity", () => {
    expect(normalizePath("/guide/%zz")).toBeNull();
  });
});

describe("canaryPath", () => {
  it("keeps the directory and the suffix the request had", () => {
    expect(canaryPath("/og/guide/garden-demo.png")).toMatch(/^\/og\/guide\/zz[0-9a-f]{32}\.png$/);
    expect(canaryPath("/guide/garden-demo")).toMatch(/^\/guide\/zz[0-9a-f]{32}$/);
    expect(canaryPath("/guide/garden-demo.html")).toMatch(/^\/guide\/zz[0-9a-f]{32}\.html$/);
    expect(canaryPath("/guide/garden-demo/")).toMatch(/^\/guide\/zz[0-9a-f]{32}\/$/);
  });

  it("names a different path every time", () => {
    expect(canaryPath("/a/b")).not.toBe(canaryPath("/a/b"));
  });
});

describe("gatedPaths", () => {
  it("holds every draft, every asset, and the manifest itself", () => {
    expect(gatedPaths(manifest)).toEqual(
      new Set([
        "/draft-manifest.json",
        "/blog/2026/code-frames-demo",
        "/og/blog/2026/code-frames-demo.png",
        "/guide/garden-demo",
        "/og/guide/garden-demo.png",
        "/garden/guide/garden-demo-be03e40dce6697b6.json",
        "/lecture/demo/deck",
        "/lecture/demo/deck/slides",
        "/og/lecture/demo/deck.png",
      ]),
    );
  });
});

describe("closureOf", () => {
  it("unions the embedded draft's page and assets", () => {
    expect(closureOf(manifest, "/blog/2026/code-frames-demo")).toEqual(
      new Set([
        "/blog/2026/code-frames-demo",
        "/og/blog/2026/code-frames-demo.png",
        "/guide/garden-demo",
        "/og/guide/garden-demo.png",
        "/garden/guide/garden-demo-be03e40dce6697b6.json",
      ]),
    );
  });

  it("does not reach back to the draft that embeds it", () => {
    expect(closureOf(manifest, "/guide/garden-demo")).not.toContain("/blog/2026/code-frames-demo");
  });

  it("is the draft alone when the manifest does not list it", () => {
    expect(closureOf(manifest, "/guide/not-a-draft")).toEqual(new Set(["/guide/not-a-draft"]));
  });

  it("gives an unknown draft only itself", () => {
    expect(closureOf(manifest, "/gone")).toEqual(new Set(["/gone"]));
  });
});

describe("the key cookie", () => {
  it("reads the uuids it carries and ignores anything else", () => {
    const header = `theme=dark; ${COOKIE_NAME}=${uuid(1)}.not-a-uuid.${uuid(2)}; other=1`;
    expect(keysFromCookie(header)).toEqual([uuid(1), uuid(2)]);
  });

  it("reads nothing from a request without one", () => {
    expect(keysFromCookie(null)).toEqual([]);
    expect(keysFromCookie("theme=dark")).toEqual([]);
  });

  it("puts the newest key first and drops the oldest past the cap", () => {
    const held = Array.from({ length: MAX_KEYS }, (unused, index) => uuid(index)).join(".");
    const next = cookieWith(`${COOKIE_NAME}=${held}`, uuid(9)).split(".");
    expect(next[0]).toBe(uuid(9));
    expect(next).toHaveLength(MAX_KEYS);
    expect(next).not.toContain(uuid(MAX_KEYS - 1));
  });

  it("holds a key once however often it is redeemed", () => {
    const cookie = cookieWith(`${COOKIE_NAME}=${uuid(1)}.${uuid(2)}`, uuid(2));
    expect(cookie.split(".")).toEqual([uuid(2), uuid(1)]);
  });
});
