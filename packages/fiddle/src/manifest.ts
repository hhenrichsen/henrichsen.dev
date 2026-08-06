// The build-vendor output consumed by host.ts. build-vendor.ts is the sole
// producer; host.ts and any later site wiring are read-only consumers.
export interface FiddleImportMap {
  imports: Record<string, string>;
}

export interface FiddleVendorManifest {
  hash: string;
  // Vendor hash + editor-stack fingerprint (see build-vendor.ts's
  // computeEditorContractMarker) — the value fiddle-runtime.ts stamps into
  // localStorage["fiddle-runtime"] after a successful activation, and what
  // the generated `vendor-stamp.generated.ts` constant is checked against
  // for eager hydration.
  stamp: string;
  frameUrl: string;
  harnessUrl: string;
  importMap: FiddleImportMap;
  // The type pack (types.json) the ts-worker fetches at first fiddle
  // activation. `tsVersion` must equal the pinned typescript the worker
  // bundles — checked at worker init, since a mismatch means the type pack
  // and the LanguageService parsing it disagree on lib/syntax shape.
  typesUrl: string;
  tsVersion: string;
}
