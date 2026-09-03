import { clearCookie, readCookie, setCookie } from "./cookies";

// The sign-in seam. A session names its subject with an issuer prefix and
// nothing else, so a second issuer — another identity provider, or a paid
// entitlement — is a new prefix rather than a new session.

export const SESSION_COOKIE = "session";
export const SESSION_MAX_AGE = 60 * 60 * 24 * 30;

export interface Session {
  sub: string;
  iat: number;
}

const encoder = new TextEncoder();

function encode(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return btoa(String.fromCharCode(...view)).replaceAll("+", "-").replaceAll("/", "_").replace(
    /=+$/,
    "",
  );
}

function decode(text: string): Uint8Array | null {
  try {
    const padded = text.replaceAll("-", "+").replaceAll("_", "/");
    const binary = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, "="));
    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  } catch {
    return null;
  }
}

function signingKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

async function sign(secret: string, message: string): Promise<string> {
  return encode(await crypto.subtle.sign("HMAC", await signingKey(secret), encoder.encode(message)));
}

async function verify(secret: string, message: string, signature: string): Promise<boolean> {
  const bytes = decode(signature);
  if (bytes === null) return false;
  return crypto.subtle.verify(
    "HMAC",
    await signingKey(secret),
    bytes,
    encoder.encode(message),
  );
}

/** The cookie value for a session: its payload, and the signature over it. */
export async function signSession(secret: string, session: Session): Promise<string> {
  const payload = encode(encoder.encode(JSON.stringify(session)));
  return `${payload}.${await sign(secret, payload)}`;
}

function parse(payload: string): Session | null {
  const bytes = decode(payload);
  if (bytes === null) return null;
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (typeof value !== "object" || value === null) return null;
    const { sub, iat } = value as Record<string, unknown>;
    if (typeof sub !== "string" || sub === "" || typeof iat !== "number") return null;
    return { sub, iat };
  } catch {
    return null;
  }
}

/** A session whose signature or age does not hold up is no session. */
export async function readSessionValue(
  secret: string,
  value: string | null,
  now = Date.now(),
): Promise<Session | null> {
  if (value === null) return null;
  const cut = value.lastIndexOf(".");
  if (cut < 1) return null;
  const payload = value.slice(0, cut);
  if (!(await verify(secret, payload, value.slice(cut + 1)))) return null;
  const session = parse(payload);
  if (session === null) return null;
  const age = Math.floor(now / 1000) - session.iat;
  return age < 0 || age > SESSION_MAX_AGE ? null : session;
}

export function sessionValueOf(request: Request): string | null {
  return readCookie(request.headers.get("Cookie"), SESSION_COOKIE);
}

export function readSession(
  secret: string,
  request: Request,
  now = Date.now(),
): Promise<Session | null> {
  return readSessionValue(secret, sessionValueOf(request), now);
}

export function sessionCookie(value: string): string {
  return setCookie(SESSION_COOKIE, value, { maxAge: SESSION_MAX_AGE });
}

export function clearedSessionCookie(): string {
  return clearCookie(SESSION_COOKIE);
}

/**
 * The CSRF token for a session: an HMAC over the session cookie itself. It
 * needs no second cookie and no server state, and it dies with the session.
 */
export function csrfToken(secret: string, sessionValue: string): Promise<string> {
  return sign(secret, `csrf:${sessionValue}`);
}

export async function csrfHolds(
  secret: string,
  sessionValue: string,
  presented: string | null,
): Promise<boolean> {
  if (presented === null) return false;
  return verify(secret, `csrf:${sessionValue}`, presented);
}

/** Whether `sub` is one of the subjects the comma list names. */
export function isOwner(ownerSubs: string, sub: string): boolean {
  return ownerSubs
    .split(",")
    .map((owner) => owner.trim())
    .filter((owner) => owner !== "")
    .includes(sub);
}
