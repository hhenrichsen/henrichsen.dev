import type { Code, Html, Parent, Root } from 'mdast';
import type { ContainerDirective } from 'mdast-util-directive';
import type { Plugin } from 'unified';
import { visit } from 'unist-util-visit';
import { escapeHtml, highlightToLines, maskQuoted } from './shared';

// Upper bound on any active line number — rejects runaway ranges that would
// hang the range loop or synthesize unbounded rows of empty HTML.
const MAX_ACTIVE_LINE = 500;

function parseActiveLines(meta: string | null | undefined): Set<number> {
    const out = new Set<number>();
    if (!meta) return out;
    const scan = maskQuoted(meta).replace(/(?:^|\s)\w+=\{[\d,\-\s]+\}/g, '');
    const match = scan.match(/\{([\d,\-\s]+)\}/);
    if (!match) return out;
    const inBounds = (n: number) => Number.isSafeInteger(n) && n >= 1 && n <= MAX_ACTIVE_LINE;
    for (const part of match[1].split(',')) {
        const segment = part.trim();
        const range = segment.match(/^(\d+)-(\d+)$/);
        if (range) {
            const start = Number(range[1]);
            const end = Number(range[2]);
            if (!inBounds(start) || !inBounds(end)) continue;
            for (let i = start; i <= end; i++) out.add(i);
        } else if (/^\d+$/.test(segment)) {
            const n = Number(segment);
            if (inBounds(n)) out.add(n);
        }
    }
    return out;
}

/**
 * Stamps `data-line` on every Shiki line span and `data-active` on the lines in
 * `active`. Active line numbers past the end (a cursor that has stepped beyond
 * the last line) are appended as empty active rows.
 */
function stampLines(inner: string, active: Set<number>): string {
    let lineIndex = 0;
    let out = '';
    for (const part of inner.split(/(?=<span class="line")/)) {
        if (!part.startsWith('<span class="line"')) {
            out += part;
            continue;
        }
        lineIndex += 1;
        const index = lineIndex;
        const mark = active.has(index) ? ' data-active="true"' : '';
        out += part.replace(
            /^<span class="line"([^>]*)>/,
            (_match, attrs: string) => `<span class="line" data-line="${index}"${mark}${attrs}>`,
        );
    }
    const maxActive = active.size ? Math.max(...active) : 0;
    for (let n = lineIndex + 1; n <= maxActive; n++) {
        const mark = active.has(n) ? ' data-active="true"' : '';
        out += `<span class="line" data-line="${n}"${mark}></span>`;
    }
    return out;
}

async function renderStepwise(directive: ContainerDirective): Promise<string> {
    const title = directive.attributes?.title ?? '';
    const codes = directive.children.filter((child): child is Code => child.type === 'code');
    const [state, source] = codes;

    const panes: string[] = [];
    if (state) {
        const inner = await highlightToLines(state.value, state.lang);
        panes.push(`<pre class="stepwise__pane stepwise__state"><code>${inner}</code></pre>`);
    }
    if (source) {
        const inner = await highlightToLines(source.value, source.lang);
        const stamped = stampLines(inner, parseActiveLines(source.meta));
        panes.push(`<pre class="stepwise__pane stepwise__src"><code>${stamped}</code></pre>`);
    }

    const header = title
        ? `<header class="stepwise__bar"><span class="stepwise__title">${escapeHtml(title)}</span></header>`
        : '';
    return `<figure class="stepwise">${header}${panes.join('')}</figure>`;
}

/**
 * Renders a `:::stepwise` container directive as a two-pane state/execution
 * frame. The first fenced code block becomes the state pane, the second
 * becomes the source pane whose `{N}` meta marks the active (executing) line.
 * Both panes are highlighted with the shared code-shell Shiki theme. The whole
 * directive node is replaced with one raw html node — stepping through a
 * sequence is just consecutive `:::stepwise` blocks, zero client JS. Directives
 * named anything other than `stepwise` pass through untouched.
 */
export const remarkStepwise: Plugin<[], Root> = () => {
    return async (tree) => {
        const targets: Array<{ directive: ContainerDirective; parent: Parent; index: number }> = [];
        visit(tree, 'containerDirective', (directive, index, parent) => {
            if (directive.name !== 'stepwise' || !parent || typeof index !== 'number') return;
            targets.push({ directive, parent, index });
        });

        const rendered = await Promise.all(targets.map((t) => renderStepwise(t.directive)));

        for (let i = 0; i < targets.length; i++) {
            const { parent, index } = targets[i];
            const child: Html = { type: 'html', value: rendered[i] };
            parent.children[index] = child;
        }
    };
};

export default remarkStepwise;
