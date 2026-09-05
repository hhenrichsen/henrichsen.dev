import { readFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path';
import type { Root, Code, Parent } from 'mdast';
import type { Node } from 'unist';
import type { Plugin } from 'unified';
import { visit } from 'unist-util-visit';
import { codeToHtml } from 'shiki';
import { codeShellShiki } from './theme';
import { syntaxCollapse } from './collapse';
import { buildDiff } from './diff';
import { resolveLanguage } from './languages';
import { CODE_SHELL_GLYPHS, FOLD_CLOSE, foldOpen, groupRuns, stampLine } from './lines';
import type { CodeShellIcons } from './lines';
import {
    extractLineSpans,
    maskQuoted,
    parseBraceRanges,
    parseString,
    resolveLang,
    stripWrappers,
} from './shared';
import { rawLeaf, shape, shapedText } from './shape';
import { TERMINAL_LANGS } from './terminal';

export interface FenceMeta {
    title?: string;
    src?: string;
    before?: string;
    after?: string;
    highlights: Set<number>;
    ins: Set<number>;
    del: Set<number>;
    focus: Set<number>;
    collapse: Set<number>;
    hasIns: boolean;
    hasDel: boolean;
    hasCollapse: boolean;
    collapsed: boolean;
}

// True for fences owned by another plugin. Those plugins run earlier in
// the pipeline and should already have consumed their blocks, but
// code-shell checks explicitly rather than assuming order.
export function isReservedFence(
    node: Code,
    reservedLangs: ReadonlySet<string> = TERMINAL_LANGS,
    reservedMeta: readonly string[] = [],
): boolean {
    const lang = (node.lang ?? '').toLowerCase();
    if (reservedLangs.has(lang)) return true;
    const meta = node.meta;
    if (!meta) return false;
    const scan = maskQuoted(meta);
    return reservedMeta.some((keyword) =>
        new RegExp(`(?:^|\\s)${keyword}(?:\\s|$)`).test(scan),
    );
}

/**
 * A `key={1,3-5}` range. `present` and `lines` come from one match, so a key
 * written with an empty range still reads as present.
 *
 * This grammar is not `tokenizeMeta`'s: a range may carry whitespace
 * (`ins={1, 3}`), which the tokenizer's unquoted-value rule would cut short.
 */
function namedRange(raw: string, key: string): { present: boolean; lines: Set<number> } {
    const match = raw.match(new RegExp(`(?:^|\\s)${key}=\\{([\\d,\\-\\s]+)\\}`));
    return { present: match !== null, lines: match ? parseBraceRanges(match[1]) : new Set<number>() };
}

export function parseMeta(raw: string | null | undefined): FenceMeta {
    const meta: FenceMeta = {
        highlights: new Set(),
        ins: new Set(),
        del: new Set(),
        focus: new Set(),
        collapse: new Set(),
        hasIns: false,
        hasDel: false,
        hasCollapse: false,
        collapsed: false,
    };
    if (!raw) return meta;

    meta.title = parseString(raw, 'title');
    meta.src = parseString(raw, 'src');
    meta.before = parseString(raw, 'before');
    meta.after = parseString(raw, 'after');

    const scan = maskQuoted(raw);

    const ins = namedRange(scan, 'ins');
    const del = namedRange(scan, 'del');
    const collapse = namedRange(scan, 'collapse');

    meta.hasIns = ins.present;
    meta.hasDel = del.present;
    meta.hasCollapse = collapse.present;
    meta.ins = ins.lines;
    meta.del = del.lines;
    meta.collapse = collapse.lines;
    meta.focus = namedRange(scan, 'focus').lines;

    // `collapsed` (no value) folds the whole block; `collapse={…}` (with value)
    // folds line ranges. The trailing word boundary keeps them distinct.
    meta.collapsed = /\bcollapsed\b/.test(scan);

    // bare {…} (and mark={…}) are highlights; strip named ranges first so their
    // braces aren't mistaken for the bare highlight range.
    meta.highlights = namedRange(scan, 'mark').lines;
    const stripped = scan.replace(/(?:^|\s)\w+=\{[\d,\-\s]+\}/g, '');
    const bare = stripped.match(/\{([\d,\-\s]+)\}/);
    if (bare) {
        for (const n of parseBraceRanges(bare[1])) meta.highlights.add(n);
    }

    return meta;
}

function normalizeSource(content: string): string {
    return content.replace(/\r\n/g, '\n').replace(/\n+$/, '');
}

/** Reads a fence-referenced file relative to the post, refusing paths outside the project root. */
async function loadSource(baseDir: string, ref: string, root: string): Promise<string> {
    const resolved = resolve(baseDir, ref);
    const rel = relative(root, resolved);
    if (rel.startsWith('..') || isAbsolute(rel)) {
        throw new Error(`remark-code-shell: refusing to read "${ref}" outside the project root`);
    }
    return normalizeSource(await readFile(resolved, 'utf8'));
}

function measureIndent(line: string): number {
    let n = 0;
    for (const ch of line) {
        if (ch === ' ') n += 1;
        else if (ch === '\t') n += 4;
        else break;
    }
    return n;
}

const CONTEXT = 2;
const MIN_RUN = 4;

// Indentation-based fallback for `syntaxCollapse`, used when no
// tree-sitter grammar matches. Less precise than the syntax pass — it can
// mistake template-literal contents for scope — but language-agnostic.
export function autoCollapse(lines: string[], changed: number[]): Set<number> {
    const N = lines.length;
    const keep = new Set<number>();
    for (const c of changed) {
        for (let i = c - CONTEXT; i <= c + CONTEXT; i++) {
            if (i >= 1 && i <= N) keep.add(i);
        }
    }

    const indent = lines.map(measureIndent);
    const walkScope = (from: number, step: number) => {
        let cur = indent[from - 1];
        for (let j = from + step; j >= 1 && j <= N; j += step) {
            if (lines[j - 1].trim() === '') continue;
            if (indent[j - 1] < cur) {
                keep.add(j);
                cur = indent[j - 1];
                if (cur === 0) break;
            }
        }
    };
    for (const k of [...keep].sort((a, b) => a - b)) {
        walkScope(k, -1);
        walkScope(k, 1);
    }

    const collapse = new Set<number>();
    let run: number[] = [];
    const flush = () => {
        if (run.length >= MIN_RUN) for (const n of run) collapse.add(n);
        run = [];
    };
    for (let i = 1; i <= N; i++) {
        if (keep.has(i)) flush();
        else run.push(i);
    }
    flush();
    return collapse;
}

// Rewrites the per-line spans Shiki produced: stamps `data-line` plus the
// highlight/diff/focus markers, and wraps each contiguous `collapse` range
// in a clickable fold that starts closed. Folds use overflow collapse
// rather than `display:none` so the line-number counter stays continuous.
function processLines(inner: string, meta: FenceMeta, icons: CodeShellIcons): string {
    const foldStart = new Map<number, number>();
    const foldEnd = new Set<number>();
    for (const [start, end] of groupRuns(meta.collapse)) {
        foldStart.set(start, end - start + 1);
        foldEnd.add(end);
    }

    let lineIndex = 0;
    let open = false;
    let out = '';
    for (const part of inner.split(/(?=<span class="line")/)) {
        if (!part.startsWith('<span class="line"')) {
            out += part;
            continue;
        }
        lineIndex += 1;
        const piece = stampLine(part, {
            line: lineIndex,
            highlighted: meta.highlights.has(lineIndex),
            ins: meta.ins.has(lineIndex),
            del: meta.del.has(lineIndex),
            faded: meta.focus.size > 0 && !meta.focus.has(lineIndex),
        });
        const count = foldStart.get(lineIndex);
        if (count !== undefined) {
            out += foldOpen(count, icons);
            open = true;
        }
        out += piece;
        if (open && foldEnd.has(lineIndex)) {
            out += FOLD_CLOSE;
            open = false;
        }
    }
    if (open) out += FOLD_CLOSE;
    return out;
}

async function renderShell(
    node: Code,
    baseDir: string,
    root: string,
    icons: CodeShellIcons,
): Promise<Node> {
    const meta = parseMeta(node.meta);
    const lang = resolveLang(node.lang);
    const highlight = (code: string) => codeToHtml(code, { lang, theme: codeShellShiki });

    let inner: string;
    if (meta.before && meta.after) {
        const before = await loadSource(baseDir, meta.before, root);
        const after = await loadSource(baseDir, meta.after, root);
        const diff = await buildDiff(before, after, node.lang);
        if (!meta.hasIns) meta.ins = diff.ins;
        if (!meta.hasDel) meta.del = diff.del;
        // Manual `collapse={…}` augments the auto folds rather than replacing them,
        // so a block can hand-collapse extra runs (e.g. comment removals) on top.
        const autoFolds =
            (await syntaxCollapse(diff.lines.join('\n'), node.lang, diff.changed)) ??
            autoCollapse(diff.lines, diff.changed);
        for (const line of autoFolds) meta.collapse.add(line);

        // Highlight each version as a complete, valid file so changed function
        // headers tokenize correctly, then stitch the per-line spans into the diff
        // view. Falls back to highlighting the combined text if the span counts
        // don't line up with the diff (e.g. an empty source).
        const beforeSpans = extractLineSpans(stripWrappers(await highlight(before)));
        const afterSpans = extractLineSpans(stripWrappers(await highlight(after)));
        const stitched = diff.origins.map((o) =>
            o.from === 'before' ? beforeSpans[o.idx] : afterSpans[o.idx],
        );
        inner = stitched.every((s) => s !== undefined)
            ? stitched.join('\n')
            : stripWrappers(await highlight(diff.lines.join('\n')));
    } else {
        const value = meta.src
            ? await loadSource(baseDir, meta.src, root)
            : (node.value ?? '').replace(/^(?:[ \t]*\n)+/, '').replace(/(?:\n[ \t]*)+$/, '');
        inner = stripWrappers(await highlight(value));
    }

    if (!meta.title) {
        const ref = meta.after ?? meta.src;
        if (ref) meta.title = basename(ref);
    }

    const hasMarkers =
        meta.highlights.size > 0 || meta.ins.size > 0 || meta.del.size > 0 || meta.focus.size > 0;
    if (hasMarkers || meta.collapse.size > 0) {
        inner = processLines(inner, meta, icons);
    }

    const language = resolveLanguage(node.lang);

    const bar: Node[] = [shapedText('span', { className: ['code-shell__tag'] }, language.name)];
    if (meta.title) {
        bar.push(shapedText('span', { className: ['code-shell__title'] }, meta.title));
    }
    bar.push(shape('span', { className: ['code-shell__rule'], ariaHidden: 'true' }, []));
    bar.push(shapedText('button', { className: ['code-shell__copy'], type: 'button' }, 'Copy'));

    const body = shape('pre', { className: ['code-shell__body'], tabIndex: 0 }, [
        shape('code', { className: ['code-shell__code'] }, [rawLeaf(inner)]),
    ]);

    const properties: Record<string, unknown> = {
        className: ['code-shell'],
        dataLang: node.lang ?? 'text',
        style: `--lang-color:${language.color}`,
    };
    if (meta.focus.size > 0) properties.dataHasFocus = 'true';

    const children: Node[] = [shape('header', { className: ['code-shell__bar'] }, bar)];
    if (meta.collapsed) {
        properties.dataCollapsible = 'true';
        properties.dataOpen = 'false';
        const lineCount = (inner.match(/<span class="line"/g) ?? []).length;
        children.push(
            shape('div', { className: ['code-shell__fold'] }, [
                shape('div', { className: ['code-shell__foldinner'] }, [body]),
            ]),
            shape(
                'button',
                { className: ['code-shell__expand'], type: 'button', ariaExpanded: 'false' },
                [
                    shape('span', { className: ['code-shell__chev'], ariaHidden: 'true' }, [
                        rawLeaf(icons.fold),
                    ]),
                    shapedText(
                        'span',
                        { className: ['code-shell__expand-label'] },
                        `${lineCount} ${lineCount === 1 ? 'line' : 'lines'} hidden`,
                    ),
                ],
            ),
        );
    } else {
        children.push(body);
    }
    children.push(shape('footer', { className: ['code-shell__corners'], ariaHidden: 'true' }, []));

    return shape('figure', properties, children);
}

export interface CodeShellOptions {
    icons?: Partial<CodeShellIcons>;
    /** Fence languages another renderer in the pipeline owns. Terminal langs always count. */
    reservedLangs?: readonly string[];
    /** Fence meta keywords another plugin claims. */
    reservedMeta?: readonly string[];
}

export const remarkCodeShell: Plugin<[CodeShellOptions?], Root> = (options = {}) => {
    const icons = { ...CODE_SHELL_GLYPHS, ...options.icons };
    const reservedLangs = new Set([...TERMINAL_LANGS, ...(options.reservedLangs ?? [])]);
    const reservedMeta = options.reservedMeta ?? [];
    return async (tree, file) => {
        const mdPath = file.path ?? '';
        const root = file.cwd ?? process.cwd();
        const baseDir = mdPath ? dirname(mdPath) : root;

        const nodes: Array<{ node: Code; parent: Parent; index: number }> = [];

        visit(tree, 'code', (node, index, parent) => {
            if (!parent || typeof index !== 'number') return;
            if (isReservedFence(node, reservedLangs, reservedMeta)) return;
            nodes.push({ node, parent, index });
        });

        const rendered = await Promise.all(
            nodes.map(({ node }) => renderShell(node, baseDir, root, icons)),
        );

        for (let i = 0; i < nodes.length; i++) {
            const { parent, index } = nodes[i];
            (parent.children as unknown[])[index] = rendered[i];
        }
    };
};

export default remarkCodeShell;
