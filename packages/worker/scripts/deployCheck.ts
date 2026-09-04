import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  REQUIRED_SECRETS,
  configRefusals,
  manifestRefusals,
  parseJsonc,
  resolveEnvironment,
} from "./deployRules";

const MANIFEST = fileURLToPath(new URL("../../site/dist/draft-manifest.json", import.meta.url));
const CONFIG = fileURLToPath(new URL("../wrangler.jsonc", import.meta.url));
const REPO = fileURLToPath(new URL("../../..", import.meta.url));

function argument(argv: string[], name: string): string | undefined {
  const flag = argv.indexOf(name);
  return flag === -1 ? undefined : argv[flag + 1];
}

function read(path: string, what: string): { source: string } | { refusal: string } {
  try {
    return { source: readFileSync(path, "utf8") };
  } catch {
    return { refusal: `${what} is missing — run \`bun run build:draft-serve\` first (${path})` };
  }
}

function parsed(path: string, what: string): { value: unknown } | { refusal: string } {
  const held = read(path, what);
  if ("refusal" in held) return held;
  try {
    return { value: parseJsonc(held.source) };
  } catch (error) {
    return { refusal: `${what} does not parse: ${(error as Error).message}` };
  }
}

function dirtyTree(): string | null {
  try {
    const status = execFileSync("git", ["status", "--porcelain"], { cwd: REPO, encoding: "utf8" });
    return status.trim() === "" ? null : status.trim().split("\n").length + " changed paths";
  } catch {
    return null;
  }
}

function main(): void {
  const argv = process.argv.slice(2);
  const environment = argument(argv, "--env");
  const refusals: string[] = [];

  const manifest = parsed(MANIFEST, "the build's draft-manifest.json");
  refusals.push(...("refusal" in manifest ? [manifest.refusal] : manifestRefusals(manifest.value)));

  const config = parsed(argument(argv, "--config") ?? CONFIG, "wrangler.jsonc");
  refusals.push(
    ..."refusal" in config
      ? [config.refusal]
      : configRefusals(resolveEnvironment(config.value, environment), environment),
  );

  const dirty = dirtyTree();
  if (dirty !== null) {
    console.warn(`warning: the build came from a dirty tree (${dirty})`);
  }

  const target = environment === undefined ? "workers.dev" : environment;
  if (refusals.length > 0) {
    console.error(`deploy:check refuses the ${target} deploy:`);
    for (const refusal of refusals) console.error(`  - ${refusal}`);
    process.exit(1);
  }
  console.log(`deploy:check passes for ${target}.`);
  console.log(`  secrets this deploy needs, which no file can hold: ${REQUIRED_SECRETS.join(", ")}`);
}

main();
