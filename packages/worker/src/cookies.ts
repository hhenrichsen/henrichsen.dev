/** `Cache-Control` for any response carrying or acting on a session cookie. */
export const PRIVATE = "private, no-store";

/** The value of one cookie in a request's `Cookie` header. */
export function readCookie(header: string | null, name: string): string | null {
  if (header === null) return null;
  for (const pair of header.split(";")) {
    const trimmed = pair.trim();
    if (trimmed.startsWith(`${name}=`)) return trimmed.slice(name.length + 1);
  }
  return null;
}

export interface CookieOptions {
  maxAge: number;
  path?: string;
}

export function setCookie(name: string, value: string, options: CookieOptions): string {
  const path = options.path ?? "/";
  return `${name}=${value}; Path=${path}; Max-Age=${options.maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

export function clearCookie(name: string, path = "/"): string {
  return setCookie(name, "", { maxAge: 0, path });
}
