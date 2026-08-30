// A garden shard's shape, and the one rule for keying an external URL.
// Shared by the build pass that writes the shards (util/gardenShard.ts) and
// the card runtime that reads one, and deliberately free of imports so the
// client side of that pair carries nothing but this file.

export interface GardenHeading {
  /** Heading text as the page sets it. */
  text: string;
  excerpt: string;
  /** `H2 · 3 PARAGRAPHS · 1 CODE FRAME`. */
  meta: string;
}

/** What a link with no fragment shows: the entry itself. */
export interface GardenCard {
  /** Collection kicker, uppercased. */
  collection: string;
  /** `yyyy.mm.dd`. */
  date: string;
  /** `7 MIN`, absent when the entry is too short to have one. */
  readingTime?: string;
  /** The entry's lead section. */
  excerpt: string;
}

export interface GardenShardEntry {
  title: string;
  /** Absent when the page only links to sections of this entry. */
  card?: GardenCard;
  /** Only the sections this page links to. */
  headings: Record<string, GardenHeading>;
}

export interface GardenExternal {
  domain: string;
  title?: string;
  author?: string;
  /** The excerpt the citing page authored, since the build fetches nothing. */
  quote: string;
  /** `RETRIEVED 2026.08.14`'s date half. */
  retrieved?: string;
}

/** Card data for one page's links, and nothing else. */
export interface GardenShard {
  /** Keyed by route. */
  entries: Record<string, GardenShardEntry>;
  /** Keyed by `externalKey`. */
  external: Record<string, GardenExternal>;
}

/**
 * An external URL in the one form both the shard and the client key by, so a
 * link and the `:::transclude` that quotes it agree despite a trailing slash
 * or a fragment.
 */
export function externalKey(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}${parsed.search}`;
  } catch {
    return undefined;
  }
}
