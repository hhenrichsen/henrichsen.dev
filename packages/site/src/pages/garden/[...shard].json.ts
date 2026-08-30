import type { APIRoute, GetStaticPaths } from "astro";
import { getGardenShards } from "../../util/gardenShardIndex";

// Prerendered with the rest of the site: one hover-card shard per page that
// has a card to show, derived from the published corpus and the fetch
// stage's committed metadata cache. Each name carries the page it serves and
// a hash of the bytes below it, so public/_headers can serve these immutable.

const PREFIX = "/garden/";
const SUFFIX = ".json";

export const getStaticPaths: GetStaticPaths = async () =>
  [...(await getGardenShards()).values()].map((shard) => ({
    params: { shard: shard.url.slice(PREFIX.length, -SUFFIX.length) },
    props: { body: shard.body },
  }));

export const GET: APIRoute<{ body: string }> = ({ props }) =>
  new Response(props.body, { headers: { "Content-Type": "application/json" } });
