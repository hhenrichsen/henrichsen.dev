import { SELF, env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { COOKIE_NAME } from "../src/gate";
import { forgetManifest } from "../src/manifest";
import worker, { type Env } from "../src/index";

const ORIGIN = "https://drafts.example";

const KEY_A = "11111111-1111-4111-8111-111111111111";
const DRAFT_A = "/guide/garden-demo";
const KEY_B = "22222222-2222-4222-8222-222222222222";
const DRAFT_B = "/blog/2026/code-frames-demo";
const KEY_C = "33333333-3333-4333-8333-333333333333";
const DRAFT_C = "/lecture/demo/deck";

const VOLATILE = new Set(["date", "cf-ray", "report-to", "nel", "server-timing"]);

interface Snapshot {
  status: number;
  statusText: string;
  headers: [string, string][];
  body: string;
}

async function snapshot(response: Response): Promise<Snapshot> {
  return {
    status: response.status,
    statusText: response.statusText,
    headers: [...response.headers].filter(([name]) => !VOLATILE.has(name)).sort(),
    body: await response.text(),
  };
}

function get(path: string, cookie?: string): Request {
  const headers = cookie === undefined ? undefined : { Cookie: `${COOKIE_NAME}=${cookie}` };
  return new Request(`${ORIGIN}${path}`, { headers });
}

function serve(path: string, cookie?: string): Promise<Response> {
  return worker.fetch(get(path, cookie), env);
}

beforeEach(async () => {
  forgetManifest();
  const created = "2026-09-01T00:00:00.000Z";
  await env.DRAFT_KEYS.put(KEY_A, JSON.stringify({ path: DRAFT_A, created }));
  await env.DRAFT_KEYS.put(KEY_B, JSON.stringify({ path: DRAFT_B, created }));
  await env.DRAFT_KEYS.put(KEY_C, JSON.stringify({ path: DRAFT_C, created }));
});

afterEach(() => {
  forgetManifest();
});

describe("a denied path and a path that was never built", () => {
  it("answer alike for a draft page", async () => {
    expect(await snapshot(await serve(DRAFT_A))).toEqual(
      await snapshot(await serve("/guide/never-written")),
    );
  });

  it("answer alike for an OG card, cache rule and all", async () => {
    const denied = await serve("/og/guide/garden-demo.png");
    const missing = await serve("/og/guide/never-written.png");
    expect(await snapshot(denied)).toEqual(await snapshot(missing));
    expect(missing.headers.get("Cache-Control")).toBe("public, max-age=3600");
  });

  it("answer alike for a garden shard", async () => {
    expect(await snapshot(await serve("/garden/guide/garden-demo-be03e40dce6697b6.json"))).toEqual(
      await snapshot(await serve("/garden/guide/never-written.json")),
    );
  });

  it("answer alike for every spelling of the same page", async () => {
    for (const [denied, missing] of [
      [`${DRAFT_A}.html`, "/guide/never-written.html"],
      [`${DRAFT_A}/`, "/guide/never-written/"],
      [encodeURI(DRAFT_A).replace("-", "%2D"), "/guide/never-written"],
    ]) {
      expect(await snapshot(await serve(denied)), denied).toEqual(
        await snapshot(await serve(missing)),
      );
    }
  });

  it("answer alike for a key that does not exist", async () => {
    expect(await snapshot(await serve("/d/44444444-4444-4444-8444-444444444444"))).toEqual(
      await snapshot(await serve("/d/never-written")),
    );
  });

  it("answer alike for the manifest, key or no key", async () => {
    const missing = await snapshot(await serve("/never-written.json"));
    expect(await snapshot(await serve("/draft-manifest.json"))).toEqual(missing);
    expect(await snapshot(await serve("/draft-manifest.json", KEY_A))).toEqual(missing);
  });

  it("both serve the site's 404 page", async () => {
    const denied = await serve(DRAFT_A);
    const missing = await serve("/guide/never-written");
    const page = await missing.clone().text();
    expect(denied.status).toBe(404);
    expect(await snapshot(denied)).toEqual(await snapshot(missing));
    expect(page).toContain("There is no page at this address.");
  });

  it("say nothing about the draft in the body", async () => {
    const denied = await serve(DRAFT_A);
    expect(denied.status).toBe(404);
    expect(await denied.text()).not.toContain("Garden Demo");
  });
});

describe("redeeming a key", () => {
  it("sets the cookie and sends the visitor to the draft", async () => {
    const response = await serve(`/d/${KEY_A}`);
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe(DRAFT_A);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    const cookie = response.headers.get("Set-Cookie") ?? "";
    expect(cookie).toContain(`${COOKIE_NAME}=${KEY_A}`);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Path=/");
  });

  it("keeps the keys the visitor already holds", async () => {
    const response = await worker.fetch(get(`/d/${KEY_B}`, KEY_A), env);
    expect(response.headers.get("Set-Cookie")).toContain(`${COOKIE_NAME}=${KEY_B}.${KEY_A};`);
  });

  it("refuses anything that is not a live key", async () => {
    expect((await serve("/d/not-a-uuid")).status).toBe(404);
    expect((await serve(`/d/${KEY_A.replace("1", "9")}`)).status).toBe(404);
  });

  it("refuses a key whose entry is not a draft record", async () => {
    await env.DRAFT_KEYS.put(KEY_A, "{not json}");
    expect((await serve(`/d/${KEY_A}`)).status).toBe(404);
    expect((await serve(DRAFT_A, KEY_A)).status).toBe(404);
  });
});

describe("a request that carries a key", () => {
  it("serves the draft, uncacheable", async () => {
    const response = await serve(DRAFT_A, KEY_A);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("Garden Demo");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("Vary")).toBe("Cookie");
  });

  it("serves the draft's own assets", async () => {
    expect((await serve("/og/guide/garden-demo.png", KEY_A)).status).toBe(200);
    expect(
      (await serve("/garden/guide/garden-demo-be03e40dce6697b6.json", KEY_A)).status,
    ).toBe(200);
  });

  it("serves the drafts the draft embeds, and their assets", async () => {
    expect((await serve(DRAFT_B, KEY_B)).status).toBe(200);
    expect((await serve(DRAFT_A, KEY_B)).status).toBe(200);
    expect((await serve("/og/guide/garden-demo.png", KEY_B)).status).toBe(200);
  });

  it("serves the draft's slides", async () => {
    expect((await serve("/lecture/demo/deck/slides", KEY_C)).status).toBe(200);
  });

  it("serves no draft the key does not reach", async () => {
    expect((await serve(DRAFT_C, KEY_B)).status).toBe(404);
    expect((await serve("/og/lecture/demo/deck.png", KEY_B)).status).toBe(404);
    expect((await serve(DRAFT_B, KEY_A)).status).toBe(404);
  });

  it("serves every draft in a cookie that carries two keys", async () => {
    const both = `${KEY_A}.${KEY_C}`;
    expect((await serve(DRAFT_A, both)).status).toBe(200);
    expect((await serve(DRAFT_C, both)).status).toBe(200);
    expect((await serve(DRAFT_B, both)).status).toBe(404);
  });

  it("stops serving the moment the key leaves KV", async () => {
    expect((await serve(DRAFT_A, KEY_A)).status).toBe(200);
    await env.DRAFT_KEYS.delete(KEY_A);
    expect((await serve(DRAFT_A, KEY_A)).status).toBe(404);
  });

  it("reads the same draft under every spelling of its path", async () => {
    for (const spelling of [
      DRAFT_A,
      `${DRAFT_A}.html`,
      `${DRAFT_A}/`,
      `/blog/2026/../..${DRAFT_A}`,
    ]) {
      expect((await serve(spelling, KEY_A)).status, spelling).toBeLessThan(400);
    }
  });
});

describe("a public path", () => {
  const noKv: Env = { ...env, DRAFT_KEYS: keyStoreThatMustNotBeRead() };

  it("never reads KV", async () => {
    for (const path of ["/", "/guide/public-page", "/index.html", "/garden/public-shard.json"]) {
      const response = await worker.fetch(get(path), noKv);
      expect(response.status, path).toBeLessThan(400);
    }
  });

  it("keeps every rule public/_headers sets", async () => {
    const rules: [string, string, string][] = [
      ["/_astro/app.BhAsH123.js", "Cache-Control", "public, max-age=31536000, immutable"],
      ["/garden/public-shard.json", "Cache-Control", "public, max-age=31536000, immutable"],
      ["/pagefind/fragment/en_1.pf_fragment", "Cache-Control", "public, max-age=31536000, immutable"],
      ["/og/guide/public-page.png", "Cache-Control", "public, max-age=3600"],
      ["/fiddle/frame.html", "Access-Control-Allow-Origin", "*"],
      ["/fiddle/frame.html", "Cache-Control", "public, max-age=31536000, immutable"],
      ["/fiddle/manifest.json", "Cache-Control", "no-cache"],
    ];
    for (const [path, header, value] of rules) {
      const response = await worker.fetch(get(path), noKv);
      expect(response.headers.get(header), `${path} ${header}`).toBe(value);
    }
  });

  it("is never marked private the way a draft is", async () => {
    const response = await worker.fetch(get("/guide/public-page"), noKv);
    expect(response.headers.get("Cache-Control")).not.toContain("no-store");
    expect(response.headers.get("Vary")).toBeNull();
  });
});

describe("the assets pipeline", () => {
  it("hands the worker every request, so no draft is served behind its back", async () => {
    expect((await SELF.fetch(`${ORIGIN}${DRAFT_A}`)).status).toBe(404);
    expect((await SELF.fetch(`${ORIGIN}/guide/public-page`)).status).toBe(200);
  });
});

describe("a build whose manifest the worker cannot read", () => {
  it("serves nothing rather than guess what is a draft", async () => {
    const response = await worker.fetch(get("/guide/public-page"), withManifest("reject"));
    expect(response.status).toBe(404);
  });

  // Every build mode emits the manifest, so a build without one is the wrong
  // build and nothing about it can be trusted to be public.
  it("serves nothing when the build carries no manifest at all", async () => {
    const response = await worker.fetch(get("/guide/public-page"), withManifest("missing"));
    expect(response.status).toBe(404);
  });
});

function keyStoreThatMustNotBeRead(): KVNamespace {
  const store: KVNamespace = Object.create(env.DRAFT_KEYS);
  store.get = () => {
    throw new Error("a public path read the key store");
  };
  return store;
}

/** The same env, with the manifest read failing the given way. */
function withManifest(fault: "reject" | "missing"): Env {
  const assets: Fetcher = {
    fetch: (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.endsWith("/draft-manifest.json")) return env.ASSETS.fetch(input, init);
      return fault === "reject"
        ? Promise.reject(new Error("assets unavailable"))
        : Promise.resolve(new Response(null, { status: 404 }));
    },
    connect: (address: SocketAddress | string, options?: SocketOptions) =>
      env.ASSETS.connect(address, options),
  };
  return { ...env, ASSETS: assets };
}
