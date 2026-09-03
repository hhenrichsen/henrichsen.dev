import type { Root, RootContent } from "mdast";
import type { ContainerDirective } from "mdast-util-directive";
import type { Plugin } from "unified";
import { SKIP, visit } from "unist-util-visit";
import { shape } from "./hast-shape";
import { SURFACE_DIRECTIVES } from "./surfaces";
import type { Surface } from "./surfaces";

function marker(property: "dataSurface" | "dataSurfaceEnd", surface: Surface): RootContent {
  return shape("span", { [property]: surface }, []) as unknown as RootContent;
}

function markSurfaces(tree: Root): void {
  visit(tree, "containerDirective", (directive: ContainerDirective, index, parent) => {
    const surface = SURFACE_DIRECTIVES.get(directive.name);
    if (!surface || !parent || index === undefined) return;
    const region: RootContent[] = [
      marker("dataSurface", surface),
      ...(directive.children as RootContent[]),
      marker("dataSurfaceEnd", surface),
    ];
    parent.children.splice(index, 1, ...(region as typeof parent.children));
    return [SKIP, index + 1];
  });
}

/**
 * Turns `:::presentation-only` / `:::notes-only` into a marker pair around
 * the body it holds. The body is spliced into the prose around it rather
 * than wrapped, so a tagged region carries no element of its own and each
 * surface's filter can cut it out whole.
 */
export const remarkSurface: Plugin<[], Root> = () => markSurfaces;

/**
 * The same pass again, for prose transclusion parses after the first one.
 * unified keys a plugin by its attacher, so one pipeline cannot list
 * {@link remarkSurface} twice.
 */
export const remarkSurfaceAgain: Plugin<[], Root> = () => markSurfaces;

export default remarkSurface;
