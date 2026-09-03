import { readCookie } from "./cookies";

export interface DraftManifest {
  version: number;
  drafts: Record<string, { assets: string[] }>;
}

/** The manifest lists every draft path, so it is gated and never authorized. */
export const MANIFEST_PATH = "/draft-manifest.json";

export const COOKIE_NAME = "draft_keys";

/** Bounds the KV reads one request can ask for. */
export const MAX_KEYS = 8;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The identity a request path shares with the manifest. `build.format: "file"`
 * serves /x from x.html, so /x, /x.html and /x/ are one page.
 * Malformed percent-encoding has no identity.
 */
export function normalizePath(pathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const segments: string[] = [];
  for (const segment of decoded.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") segments.pop();
    else segments.push(segment);
  }
  const path = `/${segments.join("/")}`;
  return path.endsWith(".html") ? path.slice(0, -".html".length) : path;
}

/**
 * A sibling of `pathname` that no build contains. Serving the assets response
 * for this path gives a denial the status, body and `_headers` treatment of a
 * genuine miss, because every rule that matches the request matches it too.
 */
export function canaryPath(pathname: string): string {
  const token = `zz${crypto.randomUUID().replaceAll("-", "")}`;
  const trailing = pathname.endsWith("/") ? "/" : "";
  const trimmed = trailing ? pathname.slice(0, -1) : pathname;
  const cut = trimmed.lastIndexOf("/");
  const leaf = trimmed.slice(cut + 1);
  const dot = leaf.indexOf(".");
  const suffix = dot === -1 ? "" : leaf.slice(dot);
  return `${trimmed.slice(0, cut + 1)}${token}${suffix}${trailing}`;
}

const gatedCache = new WeakMap<DraftManifest, Set<string>>();

/** Every path the manifest gates. */
export function gatedPaths(manifest: DraftManifest): Set<string> {
  const known = gatedCache.get(manifest);
  if (known !== undefined) return known;
  const paths = new Set<string>([MANIFEST_PATH]);
  for (const [draft, { assets }] of Object.entries(manifest.drafts)) {
    paths.add(draft);
    for (const asset of assets) paths.add(asset);
  }
  gatedCache.set(manifest, paths);
  return paths;
}

/**
 * What a key for `draft` may serve: the draft, its assets, and the same for
 * every draft page among those assets.
 */
export function closureOf(manifest: DraftManifest, draft: string): Set<string> {
  const reached = new Set<string>();
  const expanded = new Set<string>();
  const pending = [draft];
  while (pending.length > 0) {
    const path = pending.pop() as string;
    if (expanded.has(path)) continue;
    expanded.add(path);
    reached.add(path);
    for (const asset of manifest.drafts[path]?.assets ?? []) {
      reached.add(asset);
      if (manifest.drafts[asset] !== undefined) pending.push(asset);
    }
  }
  return reached;
}

/** The uuids a visitor's cookie header carries, in order, capped. */
export function keysFromCookie(header: string | null): string[] {
  const value = readCookie(header, COOKIE_NAME);
  if (value === null) return [];
  const seen = new Set<string>();
  for (const key of value.split(".")) {
    if (UUID.test(key)) seen.add(key.toLowerCase());
  }
  return [...seen].slice(0, MAX_KEYS);
}

/** The cookie value that adds `key` to what the visitor already holds. */
export function cookieWith(header: string | null, key: string): string {
  const kept = keysFromCookie(header).filter((held) => held !== key);
  return [key, ...kept].slice(0, MAX_KEYS).join(".");
}

export function isUuid(value: string): boolean {
  return UUID.test(value);
}
