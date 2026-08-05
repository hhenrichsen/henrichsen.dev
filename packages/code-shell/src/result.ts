import type { Code, Html, Root } from 'mdast';
import type { ContainerDirective } from 'mdast-util-directive';
import type { Plugin } from 'unified';
import { visit } from 'unist-util-visit';
// Loads mdast-util-to-hast's Data augmentation (hName/hProperties).
import type {} from 'mdast-util-to-hast';
import { escapeHtml } from './shared';

function renderOutput(node: Code, exit: string | undefined): string {
    const exitCode = exit !== undefined && /^\d+$/.test(exit) ? Number(exit) : undefined;
    const failedAttr = exitCode !== undefined && exitCode !== 0 ? ' data-failed="true"' : '';
    const exitHtml =
        exitCode !== undefined
            ? ` <span class="code-result__exit">· EXIT ${exitCode}</span>`
            : '';
    const header = `<header class="code-result__bar"><span class="code-result__tag">RESULT</span>${exitHtml}</header>`;
    const value = node.value
        .replace(/\r\n?/g, '\n')
        .replace(/^(?:[ \t]*\n)+/, '')
        .replace(/(?:\n[ \t]*)+$/, '');
    return `<div class="code-result__output"${failedAttr}>${header}<pre>${escapeHtml(value)}</pre></div>`;
}

/**
 * Marks a `:::result{exit=…}` container directive as a `figure.code-result`
 * wrapper via `hName`/`hProperties`, leaving every non-`output` fenced code
 * block untouched so code-shell renders it in place later in the pipeline, and
 * replacing the ```output fence with a raw output pane. The output pane shows
 * `RESULT · EXIT <n>` chrome when `exit` is a valid integer, and `data-failed`
 * when it's non-zero. A directive with no output fence renders just the
 * wrapper. Directives named anything other than `result` pass through
 * untouched.
 */
export const remarkResult: Plugin<[], Root> = () => {
    return (tree) => {
        visit(tree, 'containerDirective', (directive: ContainerDirective) => {
            if (directive.name !== 'result') return;

            const data = directive.data ?? (directive.data = {});
            data.hName = 'figure';
            data.hProperties = { className: ['code-result'] };

            const output = directive.children.find(
                (child): child is Code =>
                    child.type === 'code' && (child.lang ?? '').toLowerCase() === 'output',
            );
            if (!output) return;

            const exit = directive.attributes?.exit;
            const html: Html = {
                type: 'html',
                value: renderOutput(output, typeof exit === 'string' ? exit : undefined),
            };
            const outputIndex = directive.children.indexOf(output);
            directive.children[outputIndex] = html;
        });
    };
};

export default remarkResult;
