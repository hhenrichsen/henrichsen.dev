import { createHash } from "node:crypto";
import type { BlockContent, DefinitionContent, Paragraph, Root, RootContent } from "mdast";
import type { ContainerDirective } from "mdast-util-directive";
import type { Plugin } from "unified";
import type { VFile } from "vfile";
import { visit } from "unist-util-visit";
// Loads mdast-util-to-hast's Data augmentation (hName/hProperties).
import type {} from "mdast-util-to-hast";
import { shape, shapedText, textLeaf, type ShapedNode } from "./hast-shape";
import { isAssetRef, scanWikilinks, type WikilinkRef } from "./wikilink";
import { withLfEndings } from "./line-endings";

type BlockChild = BlockContent | DefinitionContent;

/** The slice of a site entry a `![[slug#heading]]` embed pulls in. */
export interface TranscludedSection {
  /** Route of the target, fragment included when a heading was named. */
  href: string;
  title: string;
  /** Heading text as it reads on the target, when the embed named one. */
  headingText?: string;
  /** Footer kicker for the target's collection. */
  collection: string;
  /** Revision date the pulled prose is as of. */
  date?: Date;
  /** The section's own markdown. */
  markdown: string;
}

/**
 * `from` is the path of the file the embed is written in, so a site whose
 * corpus is not uniformly visible can answer the same slug differently for
 * different readers.
 */
export type SectionResolver = (
  slug: string,
  heading?: string,
  from?: string,
) => TranscludedSection | undefined;

export interface TranscludeOptions {
  /**
   * Section lookup for `![[…]]` embeds. The site owns it; the default
   * resolves nothing and every embed renders as an unresolved plate.
   */
  resolveSection?: SectionResolver;
  /** Container directive name the external form is authored under. */
  directiveName?: string;
  internalLabel?: string;
  externalLabel?: string;
  openLabel?: string;
  sourceLabel?: string;
  retrievedLabel?: string;
  asOfLabel?: string;
  /** Leading run of the version chip, ahead of the content hash. */
  versionPrefix?: string;
  /** Hex digits of the content hash the chip shows. */
  versionLength?: number;
  /** Stands in for a required attribute the author left out. */
  missingLabel?: string;
  /** Separator between a target's title and its heading in the header. */
  headingSeparator?: string;
  /** Embeds left exactly as authored. Attachment embeds by default. */
  ignore?: (ref: WikilinkRef) => boolean;
  formatDate?: (date: Date) => string;
  onWarning?: (message: string) => void;
}

const DEFAULTS: Required<TranscludeOptions> = {
  resolveSection: () => undefined,
  directiveName: "transclude",
  internalLabel: "FROM THIS SITE",
  externalLabel: "EXTERNAL",
  openLabel: "↗ OPEN",
  sourceLabel: "↗ SOURCE",
  retrievedLabel: "RETRIEVED",
  asOfLabel: "AS OF",
  versionPrefix: "V",
  versionLength: 4,
  missingLabel: "—",
  headingSeparator: " § ",
  ignore: isAssetRef,
  formatDate: (date) => date.toISOString().slice(0, 10).replaceAll("-", "."),
  onWarning: (message) => console.warn(message),
};

/**
 * The version chip: a short hash of the prose the reader is looking at. The
 * body itself is regenerated every build, so the chip is not a cache key —
 * it is how a reader tells one revision of a quoted section from another,
 * and it is derived from content alone, so the build stays hermetic.
 */
function versionChip(text: string, opts: Required<TranscludeOptions>): string {
  const digest = createHash("sha256").update(withLfEndings(text)).digest("hex");
  return `${opts.versionPrefix}${digest.slice(0, opts.versionLength).toUpperCase()}`;
}

function attributeOf(directive: ContainerDirective, name: string): string | undefined {
  const value = directive.attributes?.[name];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * An authored `retrieved` value in the plate's own date register. Anything
 * that is not a date passes through as written — the attribute is prose the
 * author owns, not a schema field.
 */
function retrievedText(value: string, opts: Required<TranscludeOptions>): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : opts.formatDate(date);
}

function hostnameOf(src: string): string | undefined {
  try {
    return new URL(src).hostname.replace(/^www\./, "");
  } catch {
    return undefined;
  }
}

function tick(): ShapedNode {
  return shape("span", { className: ["transclude__tick"], ariaHidden: "true" }, []);
}

function rule(): ShapedNode {
  return shape("span", { className: ["transclude__rule"], ariaHidden: "true" }, []);
}

function missing(text: string): ShapedNode {
  return shapedText("span", { className: ["transclude__missing"] }, text);
}

function plate(
  variant: "internal" | "external" | "unresolved",
  head: ShapedNode[],
  body: BlockChild[],
  foot: ShapedNode[],
  caption: string | undefined,
): ShapedNode {
  const frame = shape("div", { className: ["transclude__frame"] }, [
    shape("header", { className: ["transclude__head"] }, head),
    shape(
      "blockquote",
      { className: ["transclude__body"], dataPagefindIgnore: true },
      body,
    ),
    shape("footer", { className: ["transclude__foot"] }, foot),
  ]);
  const children: ShapedNode[] = [frame];
  if (caption) {
    children.push(shapedText("figcaption", { className: ["transclude__caption"] }, caption));
  }
  return shape("figure", { className: ["transclude", `transclude--${variant}`] }, children);
}

/**
 * Downgrades every `![[…]]` inside pulled prose to `[[…]]`, so a section
 * that itself embeds something renders that as a plain wikilink. One level
 * of transclusion, enforced on the text before it is parsed.
 */
function flattenEmbeds(markdown: string): string {
  let out = "";
  let cursor = 0;
  for (const ref of scanWikilinks(markdown)) {
    if (!ref.embed) continue;
    out += markdown.slice(cursor, ref.start) + ref.raw.slice(1);
    cursor = ref.end;
  }
  return out + markdown.slice(cursor);
}

/** The embed a paragraph consists of entirely, if that is all it holds. */
function soleEmbed(node: RootContent): ReturnType<typeof scanWikilinks>[number] | undefined {
  if (node.type !== "paragraph") return undefined;
  const paragraph = node as Paragraph;
  if (paragraph.children.length !== 1) return undefined;
  const [only] = paragraph.children;
  if (only.type !== "text") return undefined;
  const value = only.value.trim();
  const [ref, ...rest] = scanWikilinks(value);
  if (!ref || rest.length > 0 || !ref.embed) return undefined;
  return ref.raw === value ? ref : undefined;
}

/**
 * Both halves of the transclusion grammar, rendered as one framed plate:
 *
 * - `![[slug#heading]]` on a line of its own pulls that section's prose out
 *   of this site at build time (`![[slug]]` takes the entry's lead section).
 *   The body is regenerated every build, so a transclusion never goes
 *   stale; the version chip says which revision the reader is seeing.
 * - `:::transclude{src=… retrieved=…}` with the excerpt authored in its
 *   body quotes somewhere else. The build never fetches anything.
 *
 * A missing target, `src`, or `retrieved` warns and renders visibly
 * incomplete rather than failing the build.
 */
export const remarkTransclude: Plugin<[TranscludeOptions?], Root> = function (options = {}) {
  const opts: Required<TranscludeOptions> = { ...DEFAULTS, ...options };
  // The host processor's own parser, so pulled prose is parsed with exactly
  // the syntax extensions the page it lands in was parsed with.
  const processor = this as unknown as { parse(value: string): Root };

  return (tree, file: VFile) => {
    const where = file.path ?? "<unknown file>";

    visit(tree, "containerDirective", (directive: ContainerDirective, index, parent) => {
      if (directive.name !== opts.directiveName) return;
      if (index === undefined || !parent) return;

      const src = attributeOf(directive, "src");
      const retrieved = attributeOf(directive, "retrieved");
      const site = attributeOf(directive, "site") ?? (src ? hostnameOf(src) : undefined);
      const author = attributeOf(directive, "author");
      const title = attributeOf(directive, "title");
      const caption = attributeOf(directive, "caption");

      if (!src) opts.onWarning(`[remark-transclude] ${where}: :::${opts.directiveName} has no src.`);
      if (!retrieved) {
        opts.onWarning(
          `[remark-transclude] ${where}: :::${opts.directiveName} has no retrieved date.`,
        );
      }

      const head: ShapedNode[] = [
        tick(),
        shapedText("span", { className: ["transclude__tag"] }, opts.externalLabel),
        site
          ? shapedText("span", { className: ["transclude__source"] }, site)
          : missing(opts.missingLabel),
        src
          ? shapedText("a", { className: ["transclude__open"], href: src }, opts.sourceLabel)
          : missing(opts.sourceLabel),
      ];

      const foot: ShapedNode[] = [];
      if (author) {
        foot.push(
          src
            ? shapedText("a", { className: ["transclude__author"], href: src }, author)
            : shapedText("span", { className: ["transclude__author"] }, author),
        );
      }
      if (title) {
        foot.push(shapedText("span", { className: ["transclude__title"] }, title));
      }
      foot.push(rule());
      foot.push(
        retrieved
          ? shapedText(
              "span",
              { className: ["transclude__retrieved"] },
              `${opts.retrievedLabel} ${retrievedText(retrieved, opts)}`,
            )
          : missing(`${opts.retrievedLabel} ${opts.missingLabel}`),
      );

      // An authored `> quoted` body is already a blockquote and the plate
      // supplies its own — unwrap rather than nest two.
      const authored = directive.children as BlockChild[];
      const body =
        authored.length === 1 && authored[0]?.type === "blockquote"
          ? (authored[0].children as BlockChild[])
          : authored;

      parent.children[index] = plate(
        src && retrieved ? "external" : "unresolved",
        head,
        body,
        foot,
        caption,
      ) as unknown as RootContent;
    });

    visit(tree, (node, index, parent) => {
      if (index === undefined || !parent) return;
      const ref = soleEmbed(node as RootContent);
      if (!ref || opts.ignore(ref)) return;

      const section = opts.resolveSection(ref.slug, ref.heading, file.path);
      if (!section) {
        opts.onWarning(`[remark-transclude] ${where}: unresolved embed ${ref.raw}`);
        parent.children[index] = plate(
          "unresolved",
          [
            tick(),
            shapedText("span", { className: ["transclude__tag"] }, opts.internalLabel),
            missing(ref.slug),
            rule(),
          ],
          [
            {
              type: "paragraph",
              children: [textLeaf(`Unresolved embed: ${ref.raw}`)],
            } as unknown as BlockChild,
          ],
          [missing(opts.missingLabel)],
          undefined,
        ) as unknown as RootContent;
        return;
      }

      const markdown = flattenEmbeds(section.markdown);
      const source = section.headingText
        ? `${section.title}${opts.headingSeparator}${section.headingText}`
        : section.title;

      const foot: ShapedNode[] = [
        shapedText(
          "span",
          { className: ["transclude__origin"] },
          section.date
            ? `${section.collection} · ${opts.formatDate(section.date)}`
            : section.collection,
        ),
        rule(),
        shapedText("span", { className: ["transclude__version"] }, versionChip(markdown, opts)),
      ];
      if (section.date) {
        foot.push(
          shapedText(
            "span",
            { className: ["transclude__asof"] },
            `${opts.asOfLabel} ${opts.formatDate(section.date)}`,
          ),
        );
      }

      parent.children[index] = plate(
        "internal",
        [
          tick(),
          shapedText("span", { className: ["transclude__tag"] }, opts.internalLabel),
          shapedText("span", { className: ["transclude__source"] }, source),
          shapedText("a", { className: ["transclude__open"], href: section.href }, opts.openLabel),
        ],
        processor.parse(markdown).children as BlockChild[],
        foot,
        undefined,
      ) as unknown as RootContent;
    });
  };
};

export default remarkTransclude;
