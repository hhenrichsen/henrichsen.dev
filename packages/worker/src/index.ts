import { withSentry } from "@sentry/cloudflare";
import { adminPage, applyAction, draftsWithKeys } from "./admin";
import { AUTH_PREFIX, LOGIN_PATH, authRoute } from "./auth";
import type { Env } from "./env";
import {
  COOKIE_NAME,
  canaryPath,
  closureOf,
  cookieWith,
  gatedPaths,
  isUuid,
  keysFromCookie,
  normalizePath,
  type DraftManifest,
} from "./gate";
import { readKey } from "./keys";
import { loadManifest } from "./manifest";
import { sentryOptions } from "./sentry";
import { csrfHolds, csrfToken, isOwner, readSession, sessionValueOf } from "./session";

export type { Env };

const KEY_PREFIX = "/d/";
const ADMIN_PATH = "/admin/drafts";
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;
const PRIVATE = "private, no-store";

/**
 * A denied path answers exactly as a path that was never built. The canary
 * carries the request's method and headers but not its body: the body may
 * already be spoken for, and no asset response turns on it.
 */
function miss(request: Request, env: Env, url: URL): Promise<Response> {
  const canary = new URL(canaryPath(url.pathname), url);
  return env.ASSETS.fetch(
    new Request(canary, { method: request.method, headers: request.headers }),
  );
}

async function authorizedPaths(
  request: Request,
  env: Env,
  manifest: DraftManifest,
): Promise<Set<string>> {
  const keys = keysFromCookie(request.headers.get("Cookie"));
  // Only a gated path reaches these KV reads, so response time separates a
  // gated path from a missing one where the bodies do not. Accepted.
  const entries = await Promise.all(keys.map((key) => readKey(env.DRAFT_KEYS, key)));
  const paths = new Set<string>();
  for (const entry of entries) {
    if (entry === null) continue;
    for (const path of closureOf(manifest, entry.path)) paths.add(path);
  }
  return paths;
}

async function redeem(request: Request, env: Env, url: URL): Promise<Response> {
  const uuid = url.pathname.slice(KEY_PREFIX.length).replace(/\/$/, "").toLowerCase();
  const entry = isUuid(uuid) ? await readKey(env.DRAFT_KEYS, uuid) : null;
  if (entry === null) return miss(request, env, url);
  const cookie = `${COOKIE_NAME}=${cookieWith(request.headers.get("Cookie"), uuid)}`;
  return new Response(null, {
    status: 302,
    headers: {
      Location: entry.path,
      "Cache-Control": PRIVATE,
      "Set-Cookie": `${cookie}; Path=/; Max-Age=${COOKIE_MAX_AGE}; HttpOnly; Secure; SameSite=Lax`,
    },
  });
}

/**
 * Admin exists only for an owner. A signed-in visitor who is not one gets the
 * answer a missing path gets, so the surface is not advertised.
 */
async function admin(
  request: Request,
  env: Env,
  url: URL,
  manifest: DraftManifest,
): Promise<Response> {
  const value = sessionValueOf(request);
  const session = await readSession(env.SESSION_SECRET, request);
  if (session === null) {
    return new Response(null, {
      status: 302,
      headers: { Location: LOGIN_PATH, "Cache-Control": PRIVATE },
    });
  }
  if (value === null || !isOwner(env.OWNER_SUBS, session.sub)) return miss(request, env, url);
  if (url.pathname !== ADMIN_PATH) return miss(request, env, url);

  if (request.method === "POST") {
    const form = await request.formData();
    const token = form.get("csrf");
    if (!(await csrfHolds(env.SESSION_SECRET, value, typeof token === "string" ? token : null))) {
      return new Response("stale form\n", {
        status: 403,
        headers: { "Cache-Control": PRIVATE, "Content-Type": "text/plain; charset=utf-8" },
      });
    }
    await applyAction(env.DRAFT_KEYS, manifest, form);
    return new Response(null, {
      status: 303,
      headers: { Location: ADMIN_PATH, "Cache-Control": PRIVATE },
    });
  }

  const page = adminPage(
    url.origin,
    session.sub,
    await draftsWithKeys(env.DRAFT_KEYS, manifest),
    await csrfToken(env.SESSION_SECRET, value),
  );
  return new Response(page, {
    headers: { "Cache-Control": PRIVATE, "Content-Type": "text/html; charset=utf-8" },
  });
}

const handler = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith(AUTH_PREFIX)) {
      const response = await authRoute(request, env, url);
      if (response !== null) return response;
    }

    let manifest: DraftManifest;
    try {
      manifest = await loadManifest(env.ASSETS, url.origin);
    } catch {
      return miss(request, env, url);
    }

    if (url.pathname === "/admin" || url.pathname.startsWith("/admin/")) {
      return admin(request, env, url, manifest);
    }
    if (url.pathname.startsWith(KEY_PREFIX)) return redeem(request, env, url);

    const path = normalizePath(url.pathname);
    if (path === null) return miss(request, env, url);
    if (!gatedPaths(manifest).has(path)) return env.ASSETS.fetch(request);

    const authorized = await authorizedPaths(request, env, manifest);
    if (!authorized.has(path)) return miss(request, env, url);

    const response = await env.ASSETS.fetch(request);
    const gated = new Response(response.body, response);
    gated.headers.set("Cache-Control", PRIVATE);
    gated.headers.set("Vary", "Cookie");
    return gated;
  },
} satisfies ExportedHandler<Env>;

// Sentry only watches: it reports what throws and hands the response back
// untouched, so the gate's parity does not turn on whether a DSN is set.
export default withSentry(sentryOptions, handler);
