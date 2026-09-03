/**
 * Surface tagging: prose that belongs to one rendering of an entry only.
 *
 * The remark stage wraps a tagged region in a marker pair; each page keeps
 * the regions addressed to it, so neither surface ships the other's HTML.
 */

/** The two renderings an entry has. */
export const SURFACES = { presentation: "presentation", notes: "notes" } as const;

export type Surface = (typeof SURFACES)[keyof typeof SURFACES];

/** Directive name to surface. Rename a directive here and nowhere else. */
export const SURFACE_DIRECTIVES: ReadonlyMap<string, Surface> = new Map([
  ["presentation-only", SURFACES.presentation],
  ["notes-only", SURFACES.notes],
]);

// Empty elements rather than HTML comments: the MDX compiler drops comment
// nodes on the way to JSX, so a comment marker never reaches the rendered
// string an .mdx entry hands the filter.
export const SURFACE_OPEN_ATTRIBUTE = "data-surface";
export const SURFACE_CLOSE_ATTRIBUTE = "data-surface-end";

export function surfaceOpen(surface: Surface): string {
  return `<span ${SURFACE_OPEN_ATTRIBUTE}="${surface}"></span>`;
}

export function surfaceClose(surface: Surface): string {
  return `<span ${SURFACE_CLOSE_ATTRIBUTE}="${surface}"></span>`;
}

/** Marker pairs do not nest, so the inner match is the whole region. */
const REGION = new RegExp(
  `<span ${SURFACE_OPEN_ATTRIBUTE}="([a-z-]+)"></span>([\\s\\S]*?)<span ${SURFACE_CLOSE_ATTRIBUTE}="\\1"></span>`,
  "g",
);

/** Keeps `surface`'s regions, drops every other one, and removes the markers. */
export function stripSurfaces(html: string, surface: Surface): string {
  return html.replace(REGION, (_, name: string, body: string) =>
    name === surface ? body : "",
  );
}
