import type { Link, PhrasingContent, Root, Text } from "mdast";
import type { Plugin } from "unified";
import type { VFile } from "vfile";
import { visit } from "unist-util-visit";
// Loads mdast-util-to-hast's Data augmentation (hName/hProperties).
import type {} from "mdast-util-to-hast";
import { shapedText } from "./hast-shape";
import { headingSlug, isAssetRef, scanWikilinks, wikilinkLabel, type WikilinkRef } from "./wikilink";

/** What a site's content lookup returns for a slug it knows. */
export interface WikilinkResolution {
  /** Route of the target entry, without a fragment. */
  href: string;
  /** Target's display title, the default link text. */
  title: string;
}

/**
 * `from` is the path of the file the link is written in, so a site whose
 * corpus is not uniformly visible can answer the same slug differently for
 * different readers.
 */
export type WikilinkResolver = (slug: string, from?: string) => WikilinkResolution | undefined;

export interface WikilinkOptions {
  /**
   * Slug lookup. The site owns it — this plugin never reads content of its
   * own. The default resolves nothing, so an unconfigured pipeline reports
   * every link as broken rather than pretending it works.
   */
  resolve?: WikilinkResolver;
  /** Class on a resolved link. */
  className?: string;
  /** Class added alongside `className` when the slug resolves to nothing. */
  brokenClassName?: string;
  /** Prefix for a heading link's default text. */
  headingPrefix?: string;
  /** Refs left exactly as authored. Attachment embeds by default. */
  ignore?: (ref: WikilinkRef) => boolean;
  /** Where a broken link is reported. */
  onWarning?: (message: string) => void;
}

const DEFAULTS: Required<WikilinkOptions> = {
  resolve: () => undefined,
  className: "garden-link",
  brokenClassName: "garden-link--broken",
  headingPrefix: "§ ",
  ignore: isAssetRef,
  onWarning: (message) => console.warn(message),
};

function labelOf(ref: WikilinkRef, title: string | undefined, headingPrefix: string): string {
  if (ref.alias) return ref.alias;
  if (ref.heading) return `${headingPrefix}${ref.heading}`;
  return wikilinkLabel(ref, title);
}

function resolvedLink(
  ref: WikilinkRef,
  target: WikilinkResolution,
  opts: Required<WikilinkOptions>,
): Link {
  const fragment = ref.heading ? `#${headingSlug(ref.heading)}` : "";
  return {
    type: "link",
    url: `${target.href}${fragment}`,
    children: [{ type: "text", value: labelOf(ref, target.title, opts.headingPrefix) }],
    data: { hProperties: { className: [opts.className] } },
  };
}

/**
 * A slug with no entry behind it. There is no route to point at, so the
 * broken form is a span, not an anchor to nowhere — visible in the prose,
 * never a silent swallow and never a failed build (drafts reference posts
 * that do not exist yet).
 */
function brokenLink(ref: WikilinkRef, opts: Required<WikilinkOptions>): PhrasingContent {
  return shapedText(
    "span",
    {
      className: [opts.className, opts.brokenClassName],
      title: `Unresolved link: ${ref.slug}`,
    },
    labelOf(ref, ref.slug, opts.headingPrefix),
  ) as unknown as PhrasingContent;
}

/**
 * Rewrites `[[slug]]`, `[[slug|text]]`, `[[slug#heading]]` and
 * `[[slug#heading|text]]` in prose into garden links. `![[…]]` embeds that
 * remark-transclude did not claim (inline ones, and any inside a plate's
 * pulled prose) fall through to the same plain link, which is what keeps
 * transclusion depth at one.
 *
 * Only `text` nodes are visited, so wikilink syntax inside code stays
 * literal.
 */
export const remarkWikilink: Plugin<[WikilinkOptions?], Root> = (options = {}) => {
  const opts: Required<WikilinkOptions> = { ...DEFAULTS, ...options };

  return (tree, file: VFile) => {
    visit(tree, "text", (node: Text, index, parent) => {
      if (index === undefined || !parent) return;
      const refs = scanWikilinks(node.value).filter((ref) => !opts.ignore(ref));
      if (refs.length === 0) return;

      const replacement: PhrasingContent[] = [];
      let cursor = 0;
      for (const ref of refs) {
        if (ref.start > cursor) {
          replacement.push({ type: "text", value: node.value.slice(cursor, ref.start) });
        }
        const target = opts.resolve(ref.slug, file.path);
        if (target) {
          replacement.push(resolvedLink(ref, target, opts));
        } else {
          opts.onWarning(
            `[remark-wikilink] ${file.path ?? "<unknown file>"}: unresolved link ${ref.raw}`,
          );
          replacement.push(brokenLink(ref, opts));
        }
        cursor = ref.end;
      }
      if (cursor < node.value.length) {
        replacement.push({ type: "text", value: node.value.slice(cursor) });
      }

      parent.children.splice(index, 1, ...replacement);
      return index + replacement.length;
    });
  };
};

export default remarkWikilink;
