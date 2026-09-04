import type { ErrorEvent } from "@sentry/cloudflare";
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { COOKIE_NAME } from "../src/gate";
import { forgetManifest } from "../src/manifest";
import { scrubEvent, sentryOptions } from "../src/sentry";
import worker, { type Env } from "../src/index";

const ORIGIN = "https://drafts.example";
const KEY = "11111111-1111-4111-8111-111111111111";
const DRAFT = "/guide/garden-demo";
const DSN = "https://00000000000000000000000000000000@o0.ingest.sentry.io/0";

function event(request: ErrorEvent["request"]): ErrorEvent {
  return { type: undefined, request };
}

beforeEach(() => {
  forgetManifest();
});

afterEach(() => {
  forgetManifest();
});

describe("an event on its way to Sentry", () => {
  it("carries no cookie, and so no session and no keys", () => {
    const scrubbed = scrubEvent(
      event({
        headers: { Cookie: `${COOKIE_NAME}=${KEY}; session=abc.def`, "User-Agent": "probe" },
        cookies: { [COOKIE_NAME]: KEY, session: "abc.def" },
      }),
    );
    expect(JSON.stringify(scrubbed)).not.toContain(KEY);
    expect(JSON.stringify(scrubbed)).not.toContain("abc.def");
    expect(scrubbed.request?.cookies).toBeUndefined();
    expect(scrubbed.request?.headers).toEqual({ "User-Agent": "probe" });
  });

  it("carries no Authorization header", () => {
    const scrubbed = scrubEvent(event({ headers: { authorization: "Bearer gho_secret" } }));
    expect(scrubbed.request?.headers).toEqual({});
  });

  it("carries no share key in the url", () => {
    const scrubbed = scrubEvent(event({ url: `${ORIGIN}/d/${KEY}` }));
    expect(scrubbed.request?.url).toBe(`${ORIGIN}/d/[key]`);
  });

  it("leaves an event with no request alone", () => {
    expect(scrubEvent(event(undefined)).request).toBeUndefined();
  });
});

describe("the SDK's options", () => {
  it("report errors only, and nothing personal", () => {
    const options = sentryOptions({ ...env, SENTRY_DSN: DSN });
    expect(options.dsn).toBe(DSN);
    expect(options.tracesSampleRate).toBe(0);
    expect(options.sendDefaultPii).toBe(false);
  });

  it("are inert without a DSN", () => {
    expect(sentryOptions({ ...env, SENTRY_DSN: "" }).dsn).toBeUndefined();
    expect(sentryOptions(env).dsn).toBeUndefined();
  });
});

function headersOf(response: Response): [string, string][] {
  return [...response.headers].filter(([name]) => name !== "date").sort();
}

describe("a Worker reporting to Sentry", () => {
  const reporting: Env = { ...env, SENTRY_DSN: DSN };

  async function both(path: string, cookie?: string): Promise<[Response, Response]> {
    const headers = cookie === undefined ? undefined : { Cookie: `${COOKIE_NAME}=${cookie}` };
    const quiet = await worker.fetch(new Request(`${ORIGIN}${path}`, { headers }), env);
    const loud = await worker.fetch(new Request(`${ORIGIN}${path}`, { headers }), reporting);
    return [quiet, loud];
  }

  it("answers exactly as it does with Sentry off", async () => {
    await env.DRAFT_KEYS.put(
      KEY,
      JSON.stringify({ path: DRAFT, created: "2026-09-01T00:00:00.000Z" }),
    );
    for (const [path, cookie] of [
      ["/guide/public-page", undefined],
      [DRAFT, undefined],
      [DRAFT, KEY],
    ] as const) {
      const [quiet, loud] = await both(path, cookie);
      expect(loud.status, path).toBe(quiet.status);
      expect(headersOf(loud), path).toEqual(headersOf(quiet));
      expect(await loud.text(), path).toBe(await quiet.text());
    }
  });
});
