# @henrichsen.dev/worker

The draft gate: a Workers static-assets deployment of `packages/site/dist`
that serves draft pages only to a visitor holding a key for them, and answers
every other request the way the bare asset host does.

`wrangler deploy` publishes staging on workers.dev; `--env production` carries
the henrichsen.dev route. Production stays on Pages until the owner runs the
cutover in [DEPLOY.md](./DEPLOY.md).

## The gate

`draft-manifest.json` ships in every build mode and lists every draft page
with its assets — the empty manifest when the mode gates nothing. The Worker
reads it once per isolate: assets are immutable for the life of a deployment,
so one read is one read per version. A manifest that is missing or unreadable
is the wrong build, and every request is denied rather than guessed at.

Only a `DRAFT_SERVE=1` build belongs here. An `INCLUDE_DRAFTS=1` build has the
draft pages and the empty manifest, so the gate would find nothing to gate;
`worker:dev` builds the right mode for that reason, and a deploy must too. The
manifest's `"mode"` is what says so — an empty `drafts` map is legal when the
corpus has no drafts, so the mode is the only thing that tells the right build
from the wrong one, and `deploy:check` reads it.

- **Gated**: every draft page, every asset of one, and the manifest itself.
  The manifest names all the drafts, so no key ever serves it.
- **Authorized**: a key for draft A serves A, A's assets, and the same for
  every draft page among them, transitively.
- **Denied**: the response the asset host gives for a path that was never
  built — same status, same body, same `_headers` treatment. The Worker gets
  it by asking the assets binding for a sibling path that no build contains,
  so the parity holds by construction rather than by copy. With
  `not_found_handling: "404-page"` that response is the site's own 404 page,
  and the denial follows it for free.
- **Normalized**: `/x`, `/x.html`, `/x/`, `/x` percent-encoded and any dot
  segments are one identity, because `build.format: "file"` serves `/x` from
  `x.html`. Malformed encoding has no identity and is denied.

## Keys

`/d/<uuid>` looks the uuid up in KV, sets `draft_keys` and redirects to the
draft. A miss answers like any path that was never built. The Worker answers
`/d/` before the assets do, so the site build fails if it ever makes a route
there (`packages/site/src/draft/reservedRoutes.ts`).

`draft_keys` is one cookie carrying up to 8 uuids joined by `.`, newest
first: one cookie stays inside the 4KB limit and caps trivially, where a
cookie per draft would grow without bound and put the draft's identity in a
name the browser sends everywhere. It is `HttpOnly; Secure; SameSite=Lax;
Path=/`.

KV holds two records per key:

```
<uuid>                    -> { "path": "/guide/…", "created": iso }
draft#<draft path>#<uuid> -> ""   (metadata: { "created": iso })
```

The first is the gate's lookup. The second is the admin's index: a served path
never contains `#`, so `list({ prefix: "draft#<path>#" })` returns exactly that
draft's keys and costs one list over its own entries. `created` rides in the
index metadata, so listing needs no read per key.

KV is read on every gated request, so revoking a key takes effect on the next
one. (KV's own edge cache is the floor on that — up to 60s in production,
immediate locally.)

A gated path reaches those KV reads and a public one does not, so response
time separates the two where the bodies do not. Accepted.

Served drafts carry `Cache-Control: private, no-store` and `Vary: Cookie`.
Denials carry no such thing: they must be indistinguishable from a miss.

## `_headers`

The Workers runtime applies `packages/site/public/_headers` to responses from
the assets binding, 404s included, so every rule carries over unchanged and
lives where it already lived. `tests/worker.test.ts` asserts each one against
the deployed file:

| Rule | Where it lives now |
| --- | --- |
| `/_astro/*` immutable | `public/_headers`, applied by the assets binding |
| `/fiddle/*` immutable + `Access-Control-Allow-Origin` | same |
| `/fiddle/manifest.json` detach + `no-cache` | same |
| `/garden/*` immutable | same |
| `/pagefind/fragment/*`, `/pagefind/index/*` immutable | same |
| `/og/*` `max-age=3600` | same |

## Sign-in

`/auth/login` sends the visitor to GitHub with a `state` the Worker keeps in a
ten-minute cookie; `/auth/callback` refuses any state it did not issue, trades
the code for a token Worker-side, reads the account id, and sets `session`:
`<payload>.<HMAC-SHA256>` over `{ "sub": "github:<id>", "iat": <seconds> }`,
signed with `SESSION_SECRET`, `HttpOnly; Secure; SameSite=Lax`, 30 days. A
session whose signature, age, or shape does not hold up is no session.
`/auth/logout` clears it.

The callback the Worker sends GitHub comes from the request, which is the
origin the visitor typed — until a plain-http request or a proxy in front
makes it something else. `PUBLIC_ORIGIN` pins it when that happens, and
production sets it, because GitHub matches the callback exactly.

`github:` is the only place the provider is named. A second issuer — another
identity provider, or a paid entitlement — is a new `sub` prefix and the same
session, which is the seam the gate grows along:
`(path, session, keys) → serve | 404`.

## Admin

`/admin/drafts` lists the manifest's drafts, each with its keys, a mint
button, and the `https://<host>/d/<uuid>` link to copy. Owner-only, by the
`OWNER_SUBS` comma list:

- no session → 302 to `/auth/login`
- a session that is not an owner's → the answer a missing path gets; admin is
  not advertised
- any other path under `/admin/` → the same

POSTs carry a CSRF token that is an HMAC over the session cookie itself under
`SESSION_SECRET` — no second cookie, no server state, and it dies with the
session. Mint and revoke touch only paths the manifest names. Every admin
response is `private, no-store`.

## Bindings to create

```
wrangler kv namespace create draft-keys
wrangler kv namespace create draft-keys --preview
```

Put the two ids in `wrangler.jsonc` — top level and `env.production`, which
inherits neither — and the OAuth app's client id and your `OWNER_SUBS` in its
`vars`. The two secrets never live in a file:

```
wrangler secret put GITHUB_CLIENT_SECRET
wrangler secret put SESSION_SECRET
```

For `wrangler dev`, copy `.dev.vars.example` to `.dev.vars` (gitignored) and
fill it in. The OAuth app's callback URL is `<origin>/auth/callback`.

## Errors

`@sentry/cloudflare` wraps the handler and reports what throws. Errors only —
`tracesSampleRate` is 0 — and `sendDefaultPii` is false, because this Worker
sees the things the gate is made of. `beforeSend` drops what is left:

| Carrier | Treatment |
| --- | --- |
| `Cookie` / `Set-Cookie` headers | removed (the session and the keys) |
| `Authorization` header | removed (the GitHub token) |
| `request.cookies` | removed |
| `/d/<uuid>` in the request url | rewritten to `/d/[key]` |

`SENTRY_DSN` unset or empty is Sentry off. Sentry never touches a response, so
the gate's parity does not turn on whether it is configured —
`tests/sentry.test.ts` asserts both.

## Deploying

`deploy:check` reads the built manifest and `wrangler.jsonc` and refuses a
deploy that would publish the wrong thing. `deploy` runs it first.
[DEPLOY.md](./DEPLOY.md) is the cutover runbook.

## Running it

```
bun run worker:dev     # DRAFT_SERVE build, then wrangler dev
bun run worker:test    # the suite, also part of root `bun run test`
```

Seed a local key (the local store `wrangler dev` binds is the preview one):

```
wrangler kv key put --local --preview --binding DRAFT_KEYS <uuid> --path key.json
```

The suite runs against `tests/fixtures/assets`, not a site build, so it needs
no `astro build`.

## Next

- The production cutover itself, which is the owner's to run: DEPLOY.md.
