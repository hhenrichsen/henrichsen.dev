import type { CloudflareOptions, ErrorEvent } from "@sentry/cloudflare";
import type { Env } from "./env";

// The Worker sees the things the gate is made of: session cookies, draft
// keys, and the share link that carries a key in its path. None of it may
// leave in an event, so PII is off and these are stripped besides.

const SHARE_KEY =
  /\/d\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

const REDACTED = "/d/[key]";

const SECRET_HEADERS = new Set(["cookie", "set-cookie", "authorization"]);

function redactShareKey(url: string): string {
  return url.replace(SHARE_KEY, REDACTED);
}

/** Drops every carrier of a key, a session, or an identity from an event. */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  const request = event.request;
  if (request === undefined) return event;
  const headers = Object.fromEntries(
    Object.entries(request.headers ?? {}).filter(
      ([name]) => !SECRET_HEADERS.has(name.toLowerCase()),
    ),
  );
  event.request = {
    ...request,
    ...(request.url === undefined ? {} : { url: redactShareKey(request.url) }),
    headers,
  };
  delete event.request.cookies;
  return event;
}

/** No DSN is no Sentry: an unset var leaves the SDK inert. */
export function sentryOptions(env: Env): CloudflareOptions {
  return {
    dsn: env.SENTRY_DSN === "" ? undefined : env.SENTRY_DSN,
    tracesSampleRate: 0,
    sendDefaultPii: false,
    beforeSend: scrubEvent,
  };
}
