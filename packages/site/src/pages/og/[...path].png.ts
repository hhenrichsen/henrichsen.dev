import { fileURLToPath } from "node:url";
import type { APIRoute } from "astro";
import { getRenderableContent, canonicalPath } from "../../content.config";
import { renderOgCard } from "../../og/card";
import { formatDotDate } from "../../util/formatDate";
import { displayTitle } from "../../util/DisplayTitle";

type OgPost = Awaited<ReturnType<typeof getRenderableContent>>[number];

export async function getStaticPaths() {
  const posts = await getRenderableContent();
  return posts.map((post) => ({
    params: { path: canonicalPath(post).slice(1) },
    props: { post },
  }));
}

export const GET: APIRoute<{ post: OgPost }> = async ({ props }) => {
  const { post } = props;
  const heat = "heat" in post.data ? post.data.heat : undefined;
  // A recipe's `image` is the finished dish, so it sets the card. Every other
  // collection's `image` is a social-meta filename and is not art.
  const photo =
    post.collection === "recipes" && post.data.image
      ? fileURLToPath(new URL(`../../../public/img/${post.data.image}`, import.meta.url))
      : undefined;

  const png = await renderOgCard({
    type: post.data.type,
    title: displayTitle(post.data, post.id),
    date: formatDotDate(post.data.date),
    heat,
    path: canonicalPath(post).slice(1),
    photoFile: photo,
  });

  return new Response(new Uint8Array(png), {
    headers: { "Content-Type": "image/png" },
  });
};
