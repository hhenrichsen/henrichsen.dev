// GitHub is the first issuer, and the only place in this Worker that names it.
// Everything downstream sees a `sub` string.

export const ISSUER = "github";

const AUTHORIZE = "https://github.com/login/oauth/authorize";
const TOKEN = "https://github.com/login/oauth/access_token";
const USER = "https://api.github.com/user";

const AGENT = "henrichsen.dev-drafts";

export function authorizeUrl(clientId: string, redirectUri: string, state: string): string {
  const url = new URL(AUTHORIZE);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("state", state);
  url.searchParams.set("scope", "read:user");
  return url.toString();
}

async function accessToken(
  clientId: string,
  clientSecret: string,
  code: string,
  redirectUri: string,
): Promise<string | null> {
  const response = await fetch(TOKEN, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json", "User-Agent": AGENT },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: redirectUri,
    }),
  });
  if (!response.ok) return null;
  const body: unknown = await response.json();
  const token = (body as Record<string, unknown>).access_token;
  return typeof token === "string" && token !== "" ? token : null;
}

/** The subject a code stands for, or null if the exchange does not hold up. */
export async function subjectForCode(
  clientId: string,
  clientSecret: string,
  code: string,
  redirectUri: string,
): Promise<string | null> {
  try {
    const token = await accessToken(clientId, clientSecret, code, redirectUri);
    if (token === null) return null;
    const response = await fetch(USER, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "User-Agent": AGENT,
      },
    });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    const id = (body as Record<string, unknown>).id;
    return typeof id === "number" || typeof id === "string" ? `${ISSUER}:${id}` : null;
  } catch {
    return null;
  }
}
