import type { APIRoute } from "astro";
import { getEntry } from "astro:content";
import { renderOgCard } from "../../og/card";
import { formatDotDate } from "../../util/formatDate";

// A standalone page's card, alongside the per-entry cards [...path].png.ts
// mints from the collections.
export const GET: APIRoute = async () => {
  const bio = await getEntry("about", "about");
  if (!bio) throw new Error("src/content/about.md is missing; /og/about.png has no title.");

  const png = await renderOgCard({
    type: "about",
    title: bio.data.title,
    date: formatDotDate(bio.data.updated),
    path: "about",
  });

  return new Response(new Uint8Array(png), {
    headers: { "Content-Type": "image/png" },
  });
};
