import type { Code, Parent, Root } from 'mdast';
import type { Node } from 'unist';
import type { ContainerDirective } from 'mdast-util-directive';
import type { Plugin } from 'unified';
import { visit } from 'unist-util-visit';
import { highlightToLines, maskQuoted, parseBraceRanges } from './shared';
import { rawLeaf, shape, shapedText } from './shape';

// Tighter than the shared meta ceiling: an active line past the end of the
// source synthesizes an empty row, so this bounds generated DOM too.
const MAX_ACTIVE_LINE = 500;

function parseActiveLines(meta: string | null | undefined): Set<number> {
    if (!meta) return new Set<number>();
    const scan = maskQuoted(meta).replace(/(?:^|\s)\w+=\{[\d,\-\s]+\}/g, '');
    const match = scan.match(/\{([\d,\-\s]+)\}/);
    if (!match) return new Set<number>();
    return parseBraceRanges(match[1], MAX_ACTIVE_LINE);
}

// Stamps `data-line` on every Shiki line span and `data-active` on lines
// in `active`. Active line numbers past the end are appended as empty rows.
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

function pane(variant: string, inner: string): Node {
    return shape('pre', { className: ['stepwise__pane', variant] }, [
        shape('code', undefined, [rawLeaf(inner)]),
    ]);
}

async function renderStepwise(directive: ContainerDirective): Promise<Node> {
    const title = directive.attributes?.title ?? '';
    const codes = directive.children.filter((child): child is Code => child.type === 'code');
    const [state, source] = codes;

    const children: Node[] = [];
    if (title) {
        children.push(
            shape('header', { className: ['stepwise__bar'] }, [
                shapedText('span', { className: ['stepwise__title'] }, title),
            ]),
        );
    }
    if (state) {
        children.push(pane('stepwise__state', await highlightToLines(state.value, state.lang)));
    }
    if (source) {
        const inner = await highlightToLines(source.value, source.lang);
        children.push(pane('stepwise__src', stampLines(inner, parseActiveLines(source.meta))));
    }

    return shape('figure', { className: ['stepwise'] }, children);
}

// Renders a `:::stepwise` container directive as a two-pane state/
// execution frame. The first fenced code block becomes the state pane,
// the second becomes the source pane whose `{N}` meta marks the active
// line. Stepping through a sequence is just consecutive `:::stepwise`
// blocks, zero client JS.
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
            (parent.children as unknown[])[index] = rendered[i];
        }
    };
};

export default remarkStepwise;
