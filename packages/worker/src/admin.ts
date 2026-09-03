import type { DraftManifest } from "./gate";
import { listKeys, mintKey, revokeKey, type KeyListing } from "./keys";

const STYLE = `
:root {
  color-scheme: dark;
  --text: #cdd6f4;
  --subtext: #a6adc8;
  --surface: #313244;
  --base: #1e1e2e;
  --mantle: #181825;
  --crust: #11111b;
  --peach: #fab387;
  --green: #a6e3a1;
  --red: #f38ba8;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  padding: 2rem 1.5rem 4rem;
  background: var(--crust);
  color: var(--text);
  font: 14px/1.6 ui-monospace, "Cascadia Mono", Menlo, Consolas, monospace;
}
main { max-width: 60rem; margin: 0 auto; }
h1 { font-size: 1rem; letter-spacing: 0.12em; text-transform: uppercase; color: var(--peach); }
h2 { font-size: 0.9rem; margin: 0; font-weight: 600; overflow-wrap: anywhere; }
.who { color: var(--subtext); margin: 0 0 2rem; display: flex; gap: 1rem; flex-wrap: wrap; }
.draft {
  background: var(--mantle);
  border-left: 2px solid var(--surface);
  padding: 1rem 1.25rem;
  margin-bottom: 1rem;
}
.assets { color: var(--subtext); font-size: 0.8rem; margin: 0.25rem 0 1rem; }
table { border-collapse: collapse; width: 100%; table-layout: fixed; font-size: 0.8rem; }
td { padding: 0.35rem 0.75rem 0.35rem 0; vertical-align: middle; border-top: 1px solid var(--surface); }
td:last-child { padding-right: 0; text-align: right; width: 6rem; }
.link { color: var(--green); overflow-wrap: anywhere; }
.when { color: var(--subtext); white-space: nowrap; width: 7ch; }
.none { color: var(--subtext); font-size: 0.8rem; }
button {
  font: inherit;
  font-size: 0.75rem;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  background: var(--base);
  color: var(--text);
  border: 1px solid var(--surface);
  padding: 0.2rem 0.8rem;
  cursor: pointer;
}
button:hover { border-color: var(--peach); color: var(--peach); }
button.revoke:hover { border-color: var(--red); color: var(--red); }
form.mint { margin-top: 0.9rem; }
a { color: var(--peach); }
`;

function escape(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function hidden(name: string, value: string): string {
  return `<input type="hidden" name="${escape(name)}" value="${escape(value)}">`;
}

function keyRow(origin: string, draft: string, key: KeyListing, csrf: string): string {
  const link = `${origin}/d/${key.uuid}`;
  return `<tr>
    <td class="link">${escape(link)}</td>
    <td class="when">${escape(key.created.slice(0, 10))}</td>
    <td><form method="post">${hidden("csrf", csrf)}${hidden("action", "revoke")}${hidden(
      "draft",
      draft,
    )}${hidden("uuid", key.uuid)}<button class="revoke" type="submit">revoke</button></form></td>
  </tr>`;
}

function draftSection(
  origin: string,
  draft: string,
  assets: string[],
  keys: KeyListing[],
  csrf: string,
): string {
  const rows = keys.map((key) => keyRow(origin, draft, key, csrf)).join("");
  const table = rows === ""
    ? `<p class="none">no keys</p>`
    : `<table>${rows}</table>`;
  return `<section class="draft">
    <h2>${escape(draft)}</h2>
    <p class="assets">${assets.length} gated asset${assets.length === 1 ? "" : "s"}</p>
    ${table}
    <form class="mint" method="post">${hidden("csrf", csrf)}${hidden("action", "mint")}${hidden(
    "draft",
    draft,
  )}<button type="submit">mint key</button></form>
  </section>`;
}

export function adminPage(
  origin: string,
  sub: string,
  drafts: [string, string[], KeyListing[]][],
  csrf: string,
): string {
  const sections = drafts.length === 0
    ? `<p class="none">this build gates no drafts</p>`
    : drafts.map(([draft, assets, keys]) => draftSection(origin, draft, assets, keys, csrf)).join("");
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>drafts</title>
<style>${STYLE}</style>
</head><body><main>
<h1>drafts</h1>
<p class="who">${escape(sub)} <a href="/auth/logout">sign out</a></p>
${sections}
</main></body></html>
`;
}

/** The manifest's drafts with the keys KV holds for each, newest key first. */
export async function draftsWithKeys(
  store: KVNamespace,
  manifest: DraftManifest,
): Promise<[string, string[], KeyListing[]][]> {
  const paths = Object.keys(manifest.drafts).sort();
  return Promise.all(
    paths.map(async (path): Promise<[string, string[], KeyListing[]]> => [
      path,
      manifest.drafts[path].assets,
      await listKeys(store, path),
    ]),
  );
}

/** Mint and revoke only touch drafts the manifest names. */
export async function applyAction(
  store: KVNamespace,
  manifest: DraftManifest,
  form: FormData,
): Promise<void> {
  const draft = form.get("draft");
  if (typeof draft !== "string" || manifest.drafts[draft] === undefined) return;
  const action = form.get("action");
  const uuid = form.get("uuid");
  if (action === "mint") await mintKey(store, draft);
  else if (action === "revoke" && typeof uuid === "string") await revokeKey(store, draft, uuid);
}
