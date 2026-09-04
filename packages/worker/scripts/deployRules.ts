// What a deploy must be true of, as pure functions over the two files a
// deploy reads: the built manifest and wrangler.jsonc. `deployCheck.ts` is
// the shell that finds them; everything decidable lives here.

const PLACEHOLDER = /^REPLACE_WITH_/;

/** Vars a deployed Worker cannot run without. */
const REQUIRED_VARS = ["GITHUB_CLIENT_ID", "OWNER_SUBS"];

/** Secrets live outside every file, so a deploy can only name them. */
export const REQUIRED_SECRETS = ["GITHUB_CLIENT_SECRET", "SESSION_SECRET"];

const KEY_BINDING = "DRAFT_KEYS";

/** @sentry/cloudflare keeps its scopes in an AsyncLocalStorage. */
const REQUIRED_FLAG = "nodejs_als";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function record(value: unknown, key: string): Record<string, unknown> | undefined {
  const held = isRecord(value) ? value[key] : undefined;
  return isRecord(held) ? held : undefined;
}

function list(value: unknown, key: string): unknown[] {
  const held = isRecord(value) ? value[key] : undefined;
  return Array.isArray(held) ? held : [];
}

function text(value: unknown, key: string): string | undefined {
  const held = isRecord(value) ? value[key] : undefined;
  return typeof held === "string" ? held : undefined;
}

/**
 * JSON with `//` comments and trailing commas. String state is tracked, so a
 * `//` inside a route pattern stays part of the pattern.
 */
export function parseJsonc(source: string): unknown {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (inString) {
      out += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      out += char;
      continue;
    }
    if (char === "/" && source[index + 1] === "/") {
      while (index < source.length && source[index] !== "\n") index += 1;
      out += "\n";
      continue;
    }
    if (char === "/" && source[index + 1] === "*") {
      const end = source.indexOf("*/", index + 2);
      index = end === -1 ? source.length : end + 1;
      continue;
    }
    out += char;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1")) as unknown;
}

/**
 * The config wrangler actually deploys. A named environment inherits `main`,
 * `assets` and the compatibility settings; `vars`, `kv_namespaces` and
 * `routes` it does not, so they come from the environment block alone.
 */
export function resolveEnvironment(config: unknown, environment?: string): unknown {
  if (environment === undefined) return config;
  const block = record(record(config, "env"), environment);
  if (block === undefined) return undefined;
  return {
    assets: isRecord(config) ? config.assets : undefined,
    compatibility_flags: isRecord(config) ? config.compatibility_flags : undefined,
    ...block,
  };
}

/** Why this build must not be deployed to the gate. */
export function manifestRefusals(manifest: unknown): string[] {
  if (!isRecord(manifest)) return ["draft-manifest.json is not an object"];
  const refusals: string[] = [];
  if (manifest.mode !== "serve") {
    refusals.push(
      `draft-manifest.json says mode ${JSON.stringify(manifest.mode)}; the gate needs a DRAFT_SERVE build`,
    );
  }
  if (manifest.version !== 1) {
    refusals.push(`draft-manifest.json is version ${JSON.stringify(manifest.version)}, not 1`);
  }
  if (!isRecord(manifest.drafts)) refusals.push("draft-manifest.json lists no drafts map");
  return refusals;
}

/** Why this config must not be deployed. */
export function configRefusals(resolved: unknown, environment?: string): string[] {
  if (!isRecord(resolved)) {
    return [`wrangler.jsonc has no ${environment ?? "top-level"} environment`];
  }
  const refusals: string[] = [];

  const assets = record(resolved, "assets");
  if (assets === undefined) refusals.push("no assets binding");
  else {
    if (assets.binding !== "ASSETS") refusals.push("the assets binding is not ASSETS");
    if (assets.run_worker_first !== true) refusals.push("assets.run_worker_first is not true");
    if (assets.not_found_handling !== "404-page") {
      refusals.push("assets.not_found_handling is not 404-page");
    }
  }

  const flags = list(resolved, "compatibility_flags");
  if (!flags.includes(REQUIRED_FLAG)) refusals.push(`compatibility_flags lacks ${REQUIRED_FLAG}`);

  const namespace = list(resolved, "kv_namespaces").find(
    (entry) => text(entry, "binding") === KEY_BINDING,
  );
  const id = text(namespace, "id");
  if (id === undefined) refusals.push(`no ${KEY_BINDING} kv namespace`);
  else if (id === "" || PLACEHOLDER.test(id)) {
    refusals.push(`${KEY_BINDING} still holds the placeholder id`);
  }

  const vars = record(resolved, "vars");
  for (const name of REQUIRED_VARS) {
    const value = text(vars, name);
    if (value === undefined || value === "") refusals.push(`vars.${name} is not set`);
    else if (PLACEHOLDER.test(value.replace(/^github:/, ""))) {
      refusals.push(`vars.${name} still holds a placeholder`);
    }
  }

  if (environment !== undefined && list(resolved, "routes").length === 0) {
    refusals.push(`the ${environment} environment has no routes, so nothing would reach it`);
  }
  return refusals;
}
