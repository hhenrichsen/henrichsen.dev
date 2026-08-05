// The build-vendor output consumed by host.ts. build-vendor.ts is the sole
// producer; host.ts and any later site wiring are read-only consumers.
export interface FiddleImportMap {
  imports: Record<string, string>;
}

export interface FiddleVendorManifest {
  hash: string;
  frameUrl: string;
  harnessUrl: string;
  importMap: FiddleImportMap;
}
