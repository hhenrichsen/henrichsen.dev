import { clearCookie, readCookie, setCookie } from "./cookies";
import type { Env } from "./env";
import { authorizeUrl, subjectForCode } from "./oauth";
import { clearedSessionCookie, sessionCookie, signSession } from "./session";

export const AUTH_PREFIX = "/auth/";
export const CALLBACK_PATH = "/auth/callback";
export const LOGIN_PATH = "/auth/login";

const STATE_COOKIE = "oauth_state";
const STATE_MAX_AGE = 600;
const AFTER_SIGN_IN = "/admin/drafts";
const PRIVATE = "private, no-store";

function redirect(location: string, cookies: string[]): Response {
  const headers = new Headers({ Location: location, "Cache-Control": PRIVATE });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 302, headers });
}

function refused(): Response {
  return new Response("sign-in failed\n", {
    status: 400,
    headers: { "Cache-Control": PRIVATE, "Content-Type": "text/plain; charset=utf-8" },
  });
}

/**
 * GitHub matches the callback against the one the OAuth app registers, so the
 * two sides must agree on scheme and host. The request URL is that host on
 * Workers, until something in front of the Worker changes it — a plain-http
 * request, or a proxy — and `PUBLIC_ORIGIN` is the answer when it does.
 */
export function callbackUrl(env: Env, url: URL): string {
  const origin = env.PUBLIC_ORIGIN;
  return new URL(CALLBACK_PATH, origin === undefined || origin === "" ? url : origin).toString();
}

function login(env: Env, url: URL): Response {
  const state = crypto.randomUUID();
  return redirect(authorizeUrl(env.GITHUB_CLIENT_ID, callbackUrl(env, url), state), [
    setCookie(STATE_COOKIE, state, { maxAge: STATE_MAX_AGE, path: AUTH_PREFIX }),
  ]);
}

async function callback(request: Request, env: Env, url: URL): Promise<Response> {
  const expected = readCookie(request.headers.get("Cookie"), STATE_COOKIE);
  const state = url.searchParams.get("state");
  const code = url.searchParams.get("code");
  const drop = clearCookie(STATE_COOKIE, AUTH_PREFIX);
  if (expected === null || state !== expected || code === null) return refused();

  const sub = await subjectForCode(
    env.GITHUB_CLIENT_ID,
    env.GITHUB_CLIENT_SECRET,
    code,
    callbackUrl(env, url),
  );
  if (sub === null) return refused();

  const value = await signSession(env.SESSION_SECRET, { sub, iat: Math.floor(Date.now() / 1000) });
  return redirect(AFTER_SIGN_IN, [drop, sessionCookie(value)]);
}

/** Null for anything under /auth/ this Worker does not answer. */
export function authRoute(
  request: Request,
  env: Env,
  url: URL,
): Promise<Response> | Response | null {
  if (url.pathname === LOGIN_PATH) return login(env, url);
  if (url.pathname === CALLBACK_PATH) return callback(request, env, url);
  if (url.pathname === "/auth/logout") return redirect("/", [clearedSessionCookie()]);
  return null;
}
