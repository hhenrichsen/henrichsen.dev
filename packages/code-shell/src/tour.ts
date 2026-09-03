import type { Code, List, ListItem, Paragraph, PhrasingContent, Root } from 'mdast';
import type { Node } from 'unist';
import type { ContainerDirective } from 'mdast-util-directive';
import type { Plugin } from 'unified';
import { visit } from 'unist-util-visit';
import { CODE_SHELL_GLYPHS, FOLD_CLOSE, foldOpen, stampLine } from './lines';
import type { CodeShellIcons } from './lines';
import { parseMeta } from './plugin';
import { resolveLanguage } from './languages';
import { extractLineSpans, highlightToLines } from './shared';
import { rawLeaf, shape, shapedText, textLeaf } from './shape';

/** Ceiling on steps: every step ships its own rendered view of the artifact. */
export const MAX_TOUR_STEPS = 12;

export interface TourClassNames {
    figure: string;
    bar: string;
    tag: string;
    title: string;
    rule: string;
    count: string;
    views: string;
    view: string;
    foot: string;
    dots: string;
    dot: string;
    caption: string;
    nav: string;
    prev: string;
    next: string;
    list: string;
}

export const TOUR_CLASSES: TourClassNames = {
    figure: 'code-tour',
    bar: 'code-tour__bar',
    tag: 'code-tour__tag',
    title: 'code-tour__title',
    rule: 'code-tour__rule',
    count: 'code-tour__count',
    views: 'code-tour__views',
    view: 'code-tour__view',
    foot: 'code-tour__foot',
    dots: 'code-tour__dots',
    dot: 'code-tour__dot',
    caption: 'code-tour__caption',
    nav: 'code-tour__nav',
    prev: 'code-tour__prev',
    next: 'code-tour__next',
    list: 'code-tour__list',
};

/** Icon markup for the tour's own controls, injected by the site. */
export interface TourIcons extends CodeShellIcons {
    prev: string;
    next: string;
}

export const TOUR_GLYPHS: TourIcons = { ...CODE_SHELL_GLYPHS, prev: '‹', next: '›' };

export interface TourOptions {
    classNames?: Partial<TourClassNames>;
    icons?: Partial<TourIcons>;
    onWarning?: (message: string) => void;
}

/** One stop on the tour: what is shown, what is folded, and what changed. */
export interface TourStep {
    highlight: Set<number>;
    focus: Set<number>;
    collapse: Set<number>;
    ins: Set<number>;
    del: Set<number>;
    caption: PhrasingContent[];
}

export interface Tour {
    title?: string;
    lang: string | null;
    /** Every line the artifact ever holds, in fence order. */
    lines: string[];
    steps: TourStep[];
}

function firstParagraph(item: ListItem): Paragraph | undefined {
    return item.children.find((child): child is Paragraph => child.type === 'paragraph');
}

/** Drops the space the meta run leaves behind, so the caption reads clean. */
function trimEdges(caption: PhrasingContent[]): PhrasingContent[] {
    const out = [...caption];
    const first = out[0];
    if (first?.type === 'text') out[0] = { ...first, value: first.value.trimStart() };
    const last = out[out.length - 1];
    if (last?.type === 'text') out[out.length - 1] = { ...last, value: last.value.trimEnd() };
    return out;
}

/**
 * Reads one ordered-list item as a step. A leading inline-code run is the
 * step's fence meta — the same grammar a code fence takes — and the rest of
 * the paragraph is the caption.
 */
function readStep(item: ListItem): TourStep {
    const paragraph = firstParagraph(item);
    const children = paragraph?.children ?? [];
    const lead = children[0];
    const hasMeta = lead?.type === 'inlineCode';
    const meta = parseMeta(hasMeta ? lead.value : null);
    const caption = trimEdges(hasMeta ? children.slice(1) : children);
    return {
        highlight: meta.highlights,
        focus: meta.focus,
        collapse: meta.collapse,
        ins: meta.ins,
        del: meta.del,
        caption,
    };
}

/**
 * Reads the directive's one code fence and its ordered list of steps, or
 * null when the directive does not hold exactly those two — the caller then
 * leaves it alone rather than rendering a tour that drops the rest.
 */
export function parseTour(directive: ContainerDirective): Tour | null {
    const codes = directive.children.filter((child): child is Code => child.type === 'code');
    const lists = directive.children.filter(
        (child): child is List => child.type === 'list' && child.ordered === true,
    );
    const [code] = codes;
    const [list] = lists;
    if (!code || !list || list.children.length === 0) return null;
    if (codes.length > 1 || lists.length > 1) return null;
    if (directive.children.length > 2) return null;

    const meta = parseMeta(code.meta);
    return {
        title: meta.title,
        lang: code.lang ?? null,
        lines: code.value.replace(/\r\n/g, '\n').replace(/(?:\n[ \t]*)+$/, '').split('\n'),
        steps: list.children.map(readStep),
    };
}

/**
 * Fence lines the artifact holds at `index`. A line inserted by a later step
 * is not there yet; a line an earlier step deleted is already gone.
 */
export function presentAt(tour: Tour, index: number): number[] {
    const present: number[] = [];
    for (let line = 1; line <= tour.lines.length; line++) {
        const pending = tour.steps.some((step, i) => i > index && step.ins.has(line));
        const removed = tour.steps.some((step, i) => i < index && step.del.has(line));
        if (!pending && !removed) present.push(line);
    }
    return present;
}

/** One caption run per place it is shown: a step's caption is staged twice. */
function captionNodes(caption: PhrasingContent[]): Node[] {
    return caption.map((node) => structuredClone(node) as Node);
}

/** Renders one step's view: its present lines, marked and folded. */
function renderView(
    tour: Tour,
    spans: string[],
    index: number,
    classes: TourClassNames,
    icons: TourIcons,
): Node {
    const step = tour.steps[index];
    const present = presentAt(tour, index);
    let out = '';
    let open = false;

    const closeFold = (): void => {
        if (!open) return;
        out += FOLD_CLOSE;
        open = false;
    };

    for (let position = 0; position < present.length; position++) {
        const line = present[position];
        if (step.collapse.has(line)) {
            if (!open) {
                const rest = present.slice(position);
                const end = rest.findIndex((n) => !step.collapse.has(n));
                out += foldOpen(end === -1 ? rest.length : end, icons);
                open = true;
            }
        } else {
            closeFold();
        }
        const span = spans[line - 1] ?? '<span class="line"></span>';
        out += stampLine(span, {
            line,
            highlighted: step.highlight.has(line),
            ins: step.ins.has(line),
            del: step.del.has(line),
            faded: step.focus.size > 0 && !step.focus.has(line),
        });
    }
    closeFold();

    const last = index === tour.steps.length - 1;
    const properties: Record<string, unknown> = {
        className: [classes.view],
        dataStep: String(index + 1),
    };
    if (!last) properties.hidden = true;
    return shape('div', properties, [
        shape('pre', { className: ['code-shell__body'], tabIndex: 0 }, [
            shape('code', { className: ['code-shell__code'] }, [rawLeaf(out)]),
        ]),
    ]);
}

function navButton(className: string, flag: string, label: string, icon: string): Node {
    return shape('button', { className: [className], type: 'button', [flag]: true, ariaLabel: label }, [
        rawLeaf(icon),
    ]);
}

async function renderTour(tour: Tour, classes: TourClassNames, icons: TourIcons): Promise<Node> {
    const spans = extractLineSpans(await highlightToLines(tour.lines.join('\n'), tour.lang));
    const total = tour.steps.length;
    const language = resolveLanguage(tour.lang);

    const bar: Node[] = [shapedText('span', { className: [classes.tag] }, language.name)];
    if (tour.title) bar.push(shapedText('span', { className: [classes.title] }, tour.title));
    bar.push(shape('span', { className: [classes.rule], ariaHidden: 'true' }, []));
    bar.push(
        shape('span', { className: [classes.count] }, [
            textLeaf('TOUR '),
            shapedText('span', { dataTourCount: true }, `${total} / ${total}`),
        ]),
    );

    const dots = tour.steps.map((_, index) =>
        shape('li', undefined, [
            shape(
                'button',
                {
                    className: [classes.dot],
                    type: 'button',
                    dataTourDot: String(index + 1),
                    ariaLabel: `Step ${index + 1} of ${total}`,
                },
                [],
            ),
        ]),
    );

    return shape(
        'figure',
        {
            className: [classes.figure],
            dataTour: true,
            dataTourSteps: String(total),
            dataLang: tour.lang ?? 'text',
            style: `--lang-color:${language.color}`,
        },
        [
            shape('header', { className: [classes.bar] }, bar),
            shape(
                'div',
                { className: [classes.views] },
                tour.steps.map((_, index) => renderView(tour, spans, index, classes, icons)),
            ),
            shape('footer', { className: [classes.foot] }, [
                shape('ol', { className: [classes.dots] }, dots),
                shape(
                    'p',
                    { className: [classes.caption], dataTourCaption: true, ariaLive: 'polite' },
                    captionNodes(tour.steps[total - 1].caption),
                ),
                shape('div', { className: [classes.nav] }, [
                    navButton(classes.prev, 'dataTourPrev', 'Previous step', icons.prev),
                    navButton(classes.next, 'dataTourNext', 'Next step', icons.next),
                ]),
            ]),
            shape(
                'ol',
                { className: [classes.list] },
                tour.steps.map((step) => shape('li', undefined, captionNodes(step.caption))),
            ),
        ],
    );
}

/**
 * Renders a `:::tour` container directive as one code plate walked in steps.
 *
 * The directive holds ONE fenced block — every line the artifact ever holds —
 * and an ordered list of steps. A step's leading inline-code run is fence
 * meta in code-shell's own grammar (`{7-8}`, `focus={…}`, `collapse={…}`,
 * `ins={…}`, `del={…}`); the rest of the item is its caption.
 *
 * Every step ships its own rendered view, so the plate needs no client
 * script to be complete: without one the reader gets the final state and the
 * captions as a numbered list.
 */
export const remarkTour: Plugin<[TourOptions?], Root> = (options = {}) => {
    const classes = { ...TOUR_CLASSES, ...options.classNames };
    const icons = { ...TOUR_GLYPHS, ...options.icons };
    const warn = options.onWarning ?? ((message: string) => console.warn(message));

    return async (tree, file) => {
        const targets: Array<{ tour: Tour; parent: { children: unknown[] }; index: number }> = [];
        visit(tree, 'containerDirective', (directive, index, parent) => {
            if (directive.name !== 'tour' || !parent || typeof index !== 'number') return;
            const where = file.path ?? 'unknown';
            const tour = parseTour(directive);
            if (!tour) {
                warn(
                    `[remark-tour] A :::tour holds one code fence and one ordered list of steps, and nothing else (source: ${where}).`,
                );
                return;
            }
            if (tour.steps.length > MAX_TOUR_STEPS) {
                warn(
                    `[remark-tour] A :::tour is limited to ${MAX_TOUR_STEPS} steps, found ${tour.steps.length} (source: ${where}).`,
                );
                return;
            }
            targets.push({ tour, parent: parent as { children: unknown[] }, index });
        });

        const rendered = await Promise.all(
            targets.map((t) => renderTour(t.tour, classes, icons)),
        );
        for (let i = 0; i < targets.length; i++) {
            const { parent, index } = targets[i];
            parent.children[index] = rendered[i];
        }
    };
};

export default remarkTour;
