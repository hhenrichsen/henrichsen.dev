import { describe, expect, it } from "vitest";
import {
  configRefusals,
  manifestRefusals,
  parseJsonc,
  resolveEnvironment,
} from "../scripts/deployRules";

const KV_ID = "0123456789abcdef0123456789abcdef";

function config(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    compatibility_flags: ["nodejs_als"],
    assets: {
      binding: "ASSETS",
      run_worker_first: true,
      not_found_handling: "404-page",
    },
    kv_namespaces: [{ binding: "DRAFT_KEYS", id: KV_ID }],
    vars: { GITHUB_CLIENT_ID: "Iv1.abc", OWNER_SUBS: "github:1234" },
    ...overrides,
  };
}

describe("parseJsonc", () => {
  it("drops comments and keeps a // that lives inside a string", () => {
    expect(
      parseJsonc(`{
        // a route
        "routes": [{ "pattern": "https://henrichsen.dev/*" }], // trailing
      }`),
    ).toEqual({ routes: [{ pattern: "https://henrichsen.dev/*" }] });
  });
});

describe("the build a deploy is given", () => {
  it("passes when it is a DRAFT_SERVE build", () => {
    expect(manifestRefusals({ version: 1, mode: "serve", drafts: {} })).toEqual([]);
  });

  it("is refused when the mode gates nothing", () => {
    expect(manifestRefusals({ version: 1, mode: "exclude", drafts: {} })).toHaveLength(1);
    expect(manifestRefusals({ version: 1, mode: "include", drafts: {} })).toHaveLength(1);
  });

  it("is refused when the manifest carries no mode at all", () => {
    expect(manifestRefusals({ version: 1, drafts: {} })).toHaveLength(1);
  });

  it("is refused when the manifest is another version or another shape", () => {
    expect(manifestRefusals({ version: 2, mode: "serve", drafts: {} })).toHaveLength(1);
    expect(manifestRefusals({ version: 1, mode: "serve" })).toHaveLength(1);
    expect(manifestRefusals("draft-manifest")).toHaveLength(1);
  });
});

describe("the config a deploy is given", () => {
  it("passes when every binding and var is filled in", () => {
    expect(configRefusals(config())).toEqual([]);
  });

  it("is refused while the KV id is still the placeholder", () => {
    const refusals = configRefusals(
      config({ kv_namespaces: [{ binding: "DRAFT_KEYS", id: "REPLACE_WITH_KV_NAMESPACE_ID" }] }),
    );
    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toContain("placeholder");
  });

  it("is refused when the key store is not bound at all", () => {
    expect(configRefusals(config({ kv_namespaces: [] }))).toHaveLength(1);
  });

  it("is refused while a var is empty or still a placeholder", () => {
    expect(configRefusals(config({ vars: { OWNER_SUBS: "github:1234" } }))).toHaveLength(1);
    expect(
      configRefusals(
        config({
          vars: { GITHUB_CLIENT_ID: "Iv1.abc", OWNER_SUBS: "github:REPLACE_WITH_GITHUB_USER_ID" },
        }),
      ),
    ).toHaveLength(1);
  });

  it("is refused when a miss would not serve the 404 page", () => {
    expect(
      configRefusals(
        config({ assets: { binding: "ASSETS", run_worker_first: true, not_found_handling: "none" } }),
      ),
    ).toHaveLength(1);
  });

  it("is refused when the assets pipeline could answer before the gate", () => {
    expect(
      configRefusals(
        config({
          assets: { binding: "ASSETS", run_worker_first: false, not_found_handling: "404-page" },
        }),
      ),
    ).toHaveLength(1);
  });

  it("is refused without the flag Sentry's scopes need", () => {
    expect(configRefusals(config({ compatibility_flags: [] }))).toHaveLength(1);
  });
});

describe("a named environment", () => {
  const staging = config();

  it("takes the assets and flags from the top level and its own bindings from itself", () => {
    const resolved = resolveEnvironment(
      { ...staging, env: { production: { routes: [{ pattern: "henrichsen.dev/*" }], ...bindings() } } },
      "production",
    );
    expect(configRefusals(resolved, "production")).toEqual([]);
  });

  it("is refused when nothing would route to it", () => {
    const resolved = resolveEnvironment({ ...staging, env: { production: bindings() } }, "production");
    expect(configRefusals(resolved, "production")).toHaveLength(1);
  });

  it("is refused when it repeats none of the bindings it does not inherit", () => {
    const resolved = resolveEnvironment(
      { ...staging, env: { production: { routes: [{ pattern: "henrichsen.dev/*" }] } } },
      "production",
    );
    expect(configRefusals(resolved, "production").length).toBeGreaterThan(0);
  });

  it("is refused when it does not exist", () => {
    expect(configRefusals(resolveEnvironment(staging, "production"), "production")).toHaveLength(1);
  });
});

function bindings(): Record<string, unknown> {
  return {
    kv_namespaces: [{ binding: "DRAFT_KEYS", id: KV_ID }],
    vars: { GITHUB_CLIENT_ID: "Iv1.abc", OWNER_SUBS: "github:1234" },
  };
}
