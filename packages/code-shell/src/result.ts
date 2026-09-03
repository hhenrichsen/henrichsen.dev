import type { Code, Root } from 'mdast';
import type { Node } from 'unist';
import type { ContainerDirective } from 'mdast-util-directive';
import type { Plugin } from 'unified';
import { visit } from 'unist-util-visit';
// Loads mdast-util-to-hast's Data augmentation (hName/hProperties).
import type {} from 'mdast-util-to-hast';
import { shape, shapedText, textLeaf } from './shape';

function renderOutput(node: Code, exit: string | undefined): Node {
    const exitCode = exit !== undefined && /^\d+$/.test(exit) ? Number(exit) : undefined;
    const bar: Node[] = [shapedText('span', { className: ['code-result__tag'] }, 'RESULT')];
    if (exitCode !== undefined) {
        bar.push(
            textLeaf(' '),
            shapedText('span', { className: ['code-result__exit'] }, `· EXIT ${exitCode}`),
        );
    }
    const properties: Record<string, unknown> = { className: ['code-result__output'] };
    if (exitCode !== undefined && exitCode !== 0) properties.dataFailed = 'true';

    const value = node.value
        .replace(/\r\n?/g, '\n')
        .replace(/^(?:[ \t]*\n)+/, '')
        .replace(/(?:\n[ \t]*)+$/, '');
    return shape('div', properties, [
        shape('header', { className: ['code-result__bar'] }, bar),
        shapedText('pre', undefined, value),
    ]);
}

// Marks a `:::result{exit=…}` directive as a `figure.code-result` wrapper,
// leaving non-`output` fenced code untouched for code-shell to render
// later, and replacing the ```output fence with a raw output pane.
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
            const outputIndex = directive.children.indexOf(output);
            (directive.children as unknown[])[outputIndex] = renderOutput(
                output,
                typeof exit === 'string' ? exit : undefined,
            );
        });
    };
};

export default remarkResult;
