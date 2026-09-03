import type { APIRoute } from "astro";
import { canonicalPath, getRenderableContent, ogImagePath } from "../content.config";
import {
  DRAFT_MANIFEST_VERSION,
  buildDraftManifest,
  type DraftManifest,
  type DraftPage,
} from "../util/draftManifest";
import { gatesDrafts } from "../util/draftMode";
import { getGardenShards } from "../util/gardenShardIndex";
import { getGraphEntries } from "../util/gardenCorpus";
import { resolveRoutes } from "../util/linkGraph";
import { hasSlideMarkers } from "../util/slides";

// Every build mode emits this file. A mode that gates nothing emits the empty
// manifest, which lets the Worker read a MISSING one as the wrong build.

function json(manifest: DraftManifest): Response {
  return new Response(`${JSON.stringify(manifest, null, 2)}\n`, {
    headers: { "Content-Type": "application/json" },
  });
}

export const GET: APIRoute = async () => {
  if (!gatesDrafts()) return json({ version: DRAFT_MANIFEST_VERSION, drafts: {} });

  const [content, entries, shards] = await Promise.all([
    getRenderableContent(),
    getGraphEntries("all"),
    getGardenShards(),
  ]);

  const pages: DraftPage[] = content
    .filter((entry) => entry.data.draft === true)
    .map((entry) => {
      const path = canonicalPath(entry);
      const body = entry.body ?? "";
      const shard = shards.get(path);
      return {
        path,
        body,
        assets: [
          // Only lectures build a deck route; a marker-bearing draft in any
          // other collection must not list an asset that is never built.
          ...(entry.collection === "lectures" && hasSlideMarkers(body)
            ? [`${path}/slides`]
            : []),
          ogImagePath(entry),
          ...(shard ? [shard.url] : []),
        ],
      };
    });

  return json(buildDraftManifest(pages, resolveRoutes(entries)));
};
