import { buildGardenShards, type GardenShardFile } from "./gardenShard";
import { getGardenPages, getGraphEntries } from "./gardenCorpus";
import { getLinkMetadata } from "./external/store";

// The build's one set of hover-card shards, keyed by the page each serves.
// Built once: the endpoint that writes them and the layout that points at
// them read the same map, so a page's `data-garden` URL and the file behind
// it can never disagree.

let shards: Promise<Map<string, GardenShardFile>> | undefined;

function normalize(page: string): string {
  const trimmed = page.replace(/\/+$/, "");
  return trimmed === "" ? "/" : trimmed;
}

export function getGardenShards(): Promise<Map<string, GardenShardFile>> {
  shards ??= Promise.all([getGardenPages(), getGraphEntries("all")]).then(([pages, entries]) => {
    const built = buildGardenShards(pages, entries, getLinkMetadata());
    return new Map(built.map((shard) => [normalize(shard.page), shard]));
  });
  return shards;
}

/** The shard `page` points at, or undefined when it has no card to show. */
export async function gardenShardUrl(page: string): Promise<string | undefined> {
  return (await getGardenShards()).get(normalize(page))?.url;
}
