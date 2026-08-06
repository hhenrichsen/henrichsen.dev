// Item 8: build-vendor.ts bundles CORE_VENDOR_PACKAGES + EXTRA_VENDOR_PACKAGES
// at runtime but was only ever passing CORE_VENDOR_PACKAGES's specifiers to
// buildTypePack — a future component library added to EXTRA_VENDOR_PACKAGES
// would ship its runtime code but never get types, completions, or
// auto-import. buildTypePack itself takes an arbitrary specifier list; this
// proves it actually includes every entry it's given (not a hardcoded
// three), which is what makes passing the composed list in build-vendor.ts
// correct.
import { describe, it, expect } from "vitest";
import { resolve } from "path";
import { buildTypePack } from "../scripts/type-pack";

const FIDDLE_ROOT = resolve(__dirname, "..");

describe("buildTypePack — includes every specifier it's given, not a fixed set", () => {
  it("a pack built from a single root omits the other packages' entry declarations", () => {
    const pack = buildTypePack(FIDDLE_ROOT, [{ specifier: "@canvas-commons/core" }]);
    expect(pack.rootPaths).toHaveLength(1);
    expect(pack.rootPaths[0]).toContain("@canvas-commons/core");
    expect(pack.files.some((f) => f.path.includes("/node_modules/@canvas-commons/2d/"))).toBe(false);
  });

  it("an extra entry beyond the usual two vendor roots gets its own root path and files", () => {
    // Standing in for a future EXTRA_VENDOR_PACKAGES entry: any real,
    // resolvable specifier this build hasn't already treated as a "core"
    // package proves the pass-through, regardless of which package it is.
    const pack = buildTypePack(FIDDLE_ROOT, [
      { specifier: "@canvas-commons/core" },
      { specifier: "@canvas-commons/2d/jsx-runtime" },
    ]);
    expect(pack.rootPaths).toHaveLength(2);
    expect(pack.rootPaths.some((p) => p.endsWith("jsx-runtime.d.ts"))).toBe(true);
    expect(pack.files.some((f) => f.path.endsWith("jsx-runtime.d.ts"))).toBe(true);
  });
});
