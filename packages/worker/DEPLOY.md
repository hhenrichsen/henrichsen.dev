# Deploying the gate

Cutover moves henrichsen.dev from Pages to this Worker. Staging first, on
workers.dev; the Pages project stays until you delete it, and it is the
rollback.

Every step is yours to run. Nothing here happens in CI.

## 1. Key store

```
wrangler kv namespace create draft-keys
wrangler kv namespace create draft-keys --preview
```

Put the two ids in `wrangler.jsonc` — in the top-level `kv_namespaces` and in
`env.production.kv_namespaces`, which does not inherit them.

## 2. OAuth app

GitHub → Settings → Developer settings → OAuth Apps → New.

- Homepage: `https://henrichsen-dev-drafts.<subdomain>.workers.dev`
- Authorization callback URL: `https://henrichsen-dev-drafts.<subdomain>.workers.dev/auth/callback`

GitHub allows one callback URL per app, so **make a second app for the
production origin** with the callback `https://henrichsen.dev/auth/callback`,
and give the production environment that app's client id and secret.

`env.production.vars.PUBLIC_ORIGIN` is `https://henrichsen.dev`, which pins the
callback the Worker sends GitHub regardless of the origin a request arrives on
(a plain-http request would otherwise send an `http://` callback and GitHub
would refuse it). Leave `PUBLIC_ORIGIN` empty on staging.

Your GitHub numeric id is `curl -s https://api.github.com/users/<you> | jq .id`.
It goes in `OWNER_SUBS` as `github:<id>`.

## 3. Vars and secrets

Fill `vars` in both environments: `GITHUB_CLIENT_ID`, `OWNER_SUBS`,
`PUBLIC_ORIGIN`, `SENTRY_ENVIRONMENT`, `SENTRY_RELEASE`, `SENTRY_DSN`.

Secrets never live in a file:

```
wrangler secret put GITHUB_CLIENT_SECRET
wrangler secret put SESSION_SECRET                  # openssl rand -base64 48
wrangler secret put GITHUB_CLIENT_SECRET --env production
wrangler secret put SESSION_SECRET --env production
```

`SENTRY_DSN` is a var here, not a secret — a DSN only permits sending events.
Set it as a secret instead if you prefer, but not as both: wrangler refuses a
name that is a var and a secret at once. Empty is Sentry off.

`SENTRY_RELEASE` must be the same string the site build used, or the source
maps `SENTRY_AUTH_TOKEN` uploaded belong to another release. The site reads
`SENTRY_RELEASE`, then `CF_PAGES_COMMIT_SHA` (see
`packages/site/src/sentry/release.ts`), so on Workers set both the build env
var and this var to the commit sha.

## 4. Build and check

```
bun run build:draft-serve
bun run --cwd packages/worker deploy:check
```

`deploy:check` refuses a deploy when the build in `packages/site/dist` is not a
DRAFT_SERVE artifact (`draft-manifest.json` must stamp `"mode": "serve"`), when
a binding or var is missing or still a placeholder, when the assets pipeline
would answer before the gate, or when a miss would not serve the 404 page. A
dirty tree is a warning, not a refusal.

## 5. Staging

```
bun run --cwd packages/worker deploy
```

On `https://henrichsen-dev-drafts.<subdomain>.workers.dev`:

- `/` serves, `/admin/drafts` sends you to GitHub and back, and a stranger's
  session gets the 404 page there.
- Mint a key for a draft, open `/d/<uuid>`, read the draft. Revoke it and read
  the 404 page instead.
- A draft path with no key and a path that was never built give the same
  bytes: `curl -s <host>/guide/<a draft> | sha256sum` against
  `curl -s <host>/guide/never-written | sha256sum`.
- `curl -sD - -o /dev/null <host>/_astro/<any hashed file>` still says
  `immutable`, and `/fiddle/manifest.json` still says `no-cache`.

## 6. Production

Dashboard first, or the deploy has no route to claim:

1. The henrichsen.dev zone is on this account.
2. Pages no longer owns the apex: remove the custom domain from the Pages
   project (the project itself stays, as the rollback).

Then uncomment `env.production.routes` in `wrangler.jsonc` and:

```
bun run --cwd packages/worker deploy:production
```

## 7. After the cutover

- `https://henrichsen.dev/nothing-here` is the 404 page, status 404, and a
  draft with no key is byte-identical to it.
- The `_headers` rules are live on the real host (`/_astro/*` immutable,
  `/fiddle/manifest.json` no-cache, `/og/*` an hour).
- The build env for the site moves with it: `PUBLIC_POSTHOG_KEY`,
  `PUBLIC_SENTRY_DSN`, `SENTRY_AUTH_TOKEN`, `SENTRY_RELEASE` are set wherever
  you now run `bun run build:draft-serve`, not in the Pages project.
- Sentry shows the Worker's own project events, with no cookies, no
  Authorization header, and `/d/[key]` where a share link was.

## Rollback

Put the custom domain back on the Pages project. The Worker keeps serving
workers.dev, and nothing about the drafts changes — the keys are in KV, not in
the deployment.
