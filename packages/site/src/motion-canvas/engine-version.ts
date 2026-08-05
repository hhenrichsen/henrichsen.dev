// Single source of truth for the pinned @canvas-commons engine version.
// The runtime module stamps this into localStorage once it loads;
// BaseLayout's inline boot script compares against it to decide whether the
// engine chunk is already cached and containers can hydrate eagerly.
export const ENGINE_VERSION = "0.3.1";
