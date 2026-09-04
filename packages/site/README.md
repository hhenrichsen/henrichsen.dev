# Astro Starter Kit: Minimal

```sh
bun create astro@latest -- --template minimal
```

[![Open in StackBlitz](https://developer.stackblitz.com/img/open_in_stackblitz.svg)](https://stackblitz.com/github/withastro/astro/tree/latest/examples/minimal)
[![Open with CodeSandbox](https:///img/lecture-sb03.codesandbox.io/github/button-edit-lime.svg)](https://codesandbox.io/p/sandbox/github/withastro/astro/tree/latest/examples/minimal)
[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/withastro/astro?devcontainer_path=.devcontainer/minimal/devcontainer.json)

> 🧑‍🚀 **Seasoned astronaut?** Delete this file. Have fun!

## 🚀 Project Structure

Inside of your Astro project, you'll see the following folders and files:

```text
/
├── public/
├── src/
│   └── pages/
│       └── index.astro
└── package.json
```

Astro looks for `.astro` or `.md` files in the `src/pages/` directory. Each page is exposed as a route based on its file name.

There's nothing special about `src/components/`, but that's where we like to put any Astro/React/Vue/Svelte/Preact components.

Any static /img/lecture-sb03, like images, can be placed in the `public/` directory.

## 🧞 Commands

All commands are run from the root of the project, from a terminal:

| Command               | Action                                           |
| :-------------------- | :----------------------------------------------- |
| `bun install`         | Installs dependencies                            |
| `bun dev`             | Starts local dev server at `localhost:4321`      |
| `bun build`           | Build your production site to `./dist/`          |
| `bun preview`         | Preview your build locally, before deploying     |
| `bun astro ...`       | Run CLI commands like `astro add`, `astro check` |
| `bun astro -- --help` | Get help using the Astro CLI                     |

## Environment

Every variable is optional. A build with none of them ships no third-party
bytes at all.

| Variable                | Kind                | Effect when set                                                                              |
| :---------------------- | :------------------ | :------------------------------------------------------------------------------------------- |
| `PUBLIC_POSTHOG_KEY`    | public, build-time  | Emits the PostHog snippet (`src/components/core/PostHog.astro`).                              |
| `PUBLIC_POSTHOG_HOST`   | public, build-time  | PostHog ingest host. Defaults to `https://us.i.posthog.com`.                                  |
| `PUBLIC_SENTRY_DSN`     | public, build-time  | Emits the inline error queue and the lazy `@sentry/browser` chunk it loads on a first error.  |
| `SENTRY_AUTH_TOKEN`     | secret, build-time  | Generates hidden source maps, uploads them, then deletes them. Never shipped, never committed. |
| `SENTRY_RELEASE`        | build-time          | Release name for both the upload and the client. Falls back to `CF_PAGES_COMMIT_SHA`, then `local`. |
| `SENTRY_ENVIRONMENT`    | build-time          | Sentry environment. Defaults to `production`.                                                 |

Without `SENTRY_AUTH_TOKEN` the build generates no source maps and makes no
network call; the upload is skipped. With an invalid token the upload fails,
the build warns, and it still completes.

## 👀 Want to learn more?

Feel free to check [our documentation](https://docs.astro.build) or jump into our [Discord server](https://astro.build/chat).
