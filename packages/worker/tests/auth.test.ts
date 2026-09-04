import { env, fetchMock } from "cloudflare:test";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { listKeys, mintKey } from "../src/keys";
import { forgetManifest } from "../src/manifest";
import { SESSION_COOKIE, SESSION_MAX_AGE, csrfToken, signSession } from "../src/session";
import worker from "../src/index";

const ORIGIN = "https://drafts.example";
const DRAFT_A = "/guide/garden-demo";
const OWNER = "github:1234";
const STRANGER = "github:9999";

const VOLATILE = new Set(["date", "cf-ray", "report-to", "nel", "server-timing"]);

interface Snapshot {
  status: number;
  headers: [string, string][];
  body: string;
}

async function snapshot(response: Response): Promise<Snapshot> {
  return {
    status: response.status,
    headers: [...response.headers].filter(([name]) => !VOLATILE.has(name)).sort(),
    body: await response.text(),
  };
}

async function sessionFor(sub: string, ageSeconds = 0): Promise<string> {
  return signSession(env.SESSION_SECRET, {
    sub,
    iat: Math.floor(Date.now() / 1000) - ageSeconds,
  });
}

function fetchWith(path: string, cookie?: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (cookie !== undefined) headers.set("Cookie", cookie);
  return worker.fetch(new Request(`${ORIGIN}${path}`, { ...init, headers }), env);
}

function asOwner(path: string, value: string, init?: RequestInit): Promise<Response> {
  return fetchWith(path, `${SESSION_COOKIE}=${value}`, init);
}

function post(value: string, csrf: string, fields: Record<string, string>): Promise<Response> {
  const body = new FormData();
  body.set("csrf", csrf);
  for (const [name, field] of Object.entries(fields)) body.set(name, field);
  return asOwner("/admin/drafts", value, { method: "POST", body });
}

async function clearStore(): Promise<void> {
  const listed = await env.DRAFT_KEYS.list();
  await Promise.all(listed.keys.map((entry) => env.DRAFT_KEYS.delete(entry.name)));
}

beforeAll(() => {
  fetchMock.activate();
  fetchMock.disableNetConnect();
});

beforeEach(async () => {
  forgetManifest();
  await clearStore();
});

afterEach(() => {
  forgetManifest();
  fetchMock.assertNoPendingInterceptors();
});

function mockGitHub(userId: number | null): void {
  fetchMock
    .get("https://github.com")
    .intercept({ path: "/login/oauth/access_token", method: "POST" })
    .reply(200, { access_token: "gho_test" });
  if (userId === null) {
    fetchMock.get("https://api.github.com").intercept({ path: "/user" }).reply(401, {});
    return;
  }
  fetchMock.get("https://api.github.com").intercept({ path: "/user" }).reply(200, { id: userId });
}

describe("/auth/login", () => {
  it("sends the visitor to the provider with a state it remembers", async () => {
    const response = await fetchWith("/auth/login");
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get("Location") ?? "");
    expect(location.origin + location.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(location.searchParams.get("client_id")).toBe("test-client-id");
    expect(location.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/auth/callback`);
    const state = location.searchParams.get("state") ?? "";
    expect(state).not.toBe("");
    const cookie = response.headers.get("Set-Cookie") ?? "";
    expect(cookie).toContain(`oauth_state=${state}`);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Lax");
  });

  it("pins the callback to PUBLIC_ORIGIN, and derives it from the request without one", async () => {
    const pinned = await worker.fetch(new Request(`${ORIGIN}/auth/login`), {
      ...env,
      PUBLIC_ORIGIN: "https://henrichsen.dev",
    });
    expect(
      new URL(pinned.headers.get("Location") ?? "").searchParams.get("redirect_uri"),
    ).toBe("https://henrichsen.dev/auth/callback");

    const derived = await worker.fetch(new Request(`${ORIGIN}/auth/login`), {
      ...env,
      PUBLIC_ORIGIN: "",
    });
    expect(
      new URL(derived.headers.get("Location") ?? "").searchParams.get("redirect_uri"),
    ).toBe(`${ORIGIN}/auth/callback`);
  });
});

describe("/auth/callback", () => {
  it("signs the visitor in and sends them to the admin surface", async () => {
    mockGitHub(1234);
    const response = await fetchWith(
      "/auth/callback?code=abc&state=s1",
      "oauth_state=s1",
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/admin/drafts");
    const cookies = response.headers.getAll("Set-Cookie");
    expect(cookies.some((cookie) => cookie.startsWith("oauth_state=;"))).toBe(true);
    const session = cookies.find((cookie) => cookie.startsWith(`${SESSION_COOKIE}=`)) ?? "";
    expect(session).toContain("HttpOnly");
    expect(session).toContain("Secure");
    expect(session).toContain("SameSite=Lax");
    expect(session).toContain(`Max-Age=${SESSION_MAX_AGE}`);
  });

  it("refuses a state the visitor was not given", async () => {
    const response = await fetchWith("/auth/callback?code=abc&state=other", "oauth_state=s1");
    expect(response.status).toBe(400);
    expect(response.headers.get("Set-Cookie")).toBeNull();
  });

  it("refuses a callback with no state cookie at all", async () => {
    expect((await fetchWith("/auth/callback?code=abc&state=s1")).status).toBe(400);
  });

  it("refuses a callback with no code", async () => {
    expect((await fetchWith("/auth/callback?state=s1", "oauth_state=s1")).status).toBe(400);
  });

  it("refuses a code the provider will not name a user for", async () => {
    mockGitHub(null);
    expect((await fetchWith("/auth/callback?code=abc&state=s1", "oauth_state=s1")).status).toBe(400);
  });
});

describe("/auth/logout", () => {
  it("clears the session", async () => {
    const response = await asOwner("/auth/logout", await sessionFor(OWNER));
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/");
    expect(response.headers.get("Set-Cookie")).toContain(`${SESSION_COOKIE}=; Path=/; Max-Age=0`);
  });

  it("leaves a cleared session unable to reach admin", async () => {
    expect((await fetchWith("/admin/drafts", `${SESSION_COOKIE}=`)).status).toBe(302);
  });
});

describe("/admin/drafts", () => {
  it("sends a visitor with no session to sign in", async () => {
    const response = await fetchWith("/admin/drafts");
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/auth/login");
  });

  it("answers a signed-in stranger the way a missing path answers", async () => {
    const denied = await asOwner("/admin/drafts", await sessionFor(STRANGER));
    const missing = await fetchWith("/guide/never-written");
    expect(await snapshot(denied)).toEqual(await snapshot(missing));
    expect(denied.status).toBe(404);
  });

  it("answers a bad signature and an expired session the same way", async () => {
    const forged = `${(await sessionFor(OWNER)).split(".")[0]}.AAAA`;
    expect((await fetchWith("/admin/drafts", `${SESSION_COOKIE}=${forged}`)).status).toBe(302);
    const stale = await sessionFor(OWNER, SESSION_MAX_AGE + 60);
    expect((await asOwner("/admin/drafts", stale)).status).toBe(302);
  });

  it("lists the manifest's drafts to the owner, uncacheable", async () => {
    const response = await asOwner("/admin/drafts", await sessionFor(OWNER));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    const body = await response.text();
    expect(body).toContain(DRAFT_A);
    expect(body).toContain("/blog/2026/code-frames-demo");
    expect(body).toContain(OWNER);
  });

  it("answers an owner asking for anything else under /admin the missing way", async () => {
    const response = await asOwner("/admin/keys", await sessionFor(OWNER));
    expect(response.status).toBe(404);
  });
});

describe("minting from the admin surface", () => {
  it("makes a key that opens the draft through the gate, and revoking shuts it", async () => {
    const value = await sessionFor(OWNER);
    const csrf = await csrfToken(env.SESSION_SECRET, value);

    expect((await post(value, csrf, { action: "mint", draft: DRAFT_A })).status).toBe(303);
    const [key] = await listKeys(env.DRAFT_KEYS, DRAFT_A);
    expect(key).toBeDefined();

    const redeemed = await fetchWith(`/d/${key.uuid}`);
    expect(redeemed.status).toBe(302);
    expect(redeemed.headers.get("Location")).toBe(DRAFT_A);
    expect((await fetchWith(DRAFT_A, `draft_keys=${key.uuid}`)).status).toBe(200);

    expect(
      (await post(value, csrf, { action: "revoke", draft: DRAFT_A, uuid: key.uuid })).status,
    ).toBe(303);
    expect(await listKeys(env.DRAFT_KEYS, DRAFT_A)).toEqual([]);
    expect((await fetchWith(DRAFT_A, `draft_keys=${key.uuid}`)).status).toBe(404);
  });

  it("shows the owner the share link for every key the draft has", async () => {
    const minted = await mintKey(env.DRAFT_KEYS, DRAFT_A);
    const body = await (await asOwner("/admin/drafts", await sessionFor(OWNER))).text();
    expect(body).toContain(`${ORIGIN}/d/${minted.uuid}`);
  });

  it("refuses a post with no csrf token, or one from another session", async () => {
    const value = await sessionFor(OWNER);
    const theirs = await csrfToken(env.SESSION_SECRET, await sessionFor(STRANGER));
    expect((await post(value, "", { action: "mint", draft: DRAFT_A })).status).toBe(403);
    expect((await post(value, theirs, { action: "mint", draft: DRAFT_A })).status).toBe(403);
    expect(await listKeys(env.DRAFT_KEYS, DRAFT_A)).toEqual([]);
  });

  it("refuses a post from anyone who is not the owner, the missing way", async () => {
    const value = await sessionFor(STRANGER);
    const csrf = await csrfToken(env.SESSION_SECRET, value);
    const denied = await post(value, csrf, { action: "mint", draft: DRAFT_A });
    const body = new FormData();
    body.set("action", "mint");
    const missing = await fetchWith("/guide/never-written", undefined, { method: "POST", body });
    expect(await snapshot(denied)).toEqual(await snapshot(missing));
    expect(await listKeys(env.DRAFT_KEYS, DRAFT_A)).toEqual([]);
  });

  it("mints for no path the manifest does not name", async () => {
    const value = await sessionFor(OWNER);
    const csrf = await csrfToken(env.SESSION_SECRET, value);
    await post(value, csrf, { action: "mint", draft: "/guide/public-page" });
    expect(await listKeys(env.DRAFT_KEYS, "/guide/public-page")).toEqual([]);
  });
});
