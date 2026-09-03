import type { Code, Parent, Root } from 'mdast';
import type { Node } from 'unist';
import type { Plugin } from 'unified';
import { visit } from 'unist-util-visit';
import { parseString } from './shared';
import { shape, shapedText } from './shape';

/** Fence languages this renderer claims. `RESERVED_LANGS` is composed from it, so adding one here is enough to keep code-shell off it. */
export const TERMINAL_LANGS = new Set([
    'terminal',
    'term',
    'console',
    'shell-session',
    'shellsession',
]);
const PROMPTS = new Set(['$', '#', '❯', '➜']);

interface Line {
    prompt?: string;
    text: string;
}

/** Splits a leading prompt glyph (`$`, `#`, …) off a line so it renders as a command. */
function classify(line: string): Line {
    const match = line.match(/^(\s*)([$#❯➜])\s+(.*)$/);
    if (match && PROMPTS.has(match[2])) {
        return { prompt: match[2], text: match[1] + match[3] };
    }
    return { text: line };
}

function renderLine({ prompt, text }: Line): Node {
    const properties: Record<string, unknown> = { className: ['terminal__line'] };
    if (prompt) {
        properties.dataCmd = 'true';
        properties.dataPrompt = prompt;
    }
    return shapedText('span', properties, text);
}

function renderTerminal(node: Code): Node {
    const title = node.meta ? parseString(node.meta, 'title') : undefined;
    const value = (node.value ?? '')
        .replace(/\r\n?/g, '\n')
        .replace(/^(?:[ \t]*\n)+/, '')
        .replace(/(?:\n[ \t]*)+$/, '');
    const lines = value.split('\n').map(classify);
    const firstPrompt = lines.find((l) => l.prompt)?.prompt;
    const body: Node[] = lines.map(renderLine);

    // A resting cursor on a fresh prompt line, echoing the session's first prompt
    // glyph. Output-only sessions (no prompt) get no trailing prompt.
    if (firstPrompt) {
        body.push(
            shape(
                'span',
                {
                    className: ['terminal__line', 'terminal__cursorline'],
                    dataPrompt: firstPrompt,
                    ariaHidden: 'true',
                },
                [shape('span', { className: ['terminal__cursor'] }, [])],
            ),
        );
    }

    const bar: Node[] = [shapedText('span', { className: ['terminal__tag'] }, 'SHELL')];
    if (title) bar.push(shapedText('span', { className: ['terminal__title'] }, title));
    bar.push(shape('span', { className: ['terminal__rule'], ariaHidden: 'true' }, []));
    if (firstPrompt) {
        bar.push(
            shapedText('button', { className: ['terminal__copy'], type: 'button' }, 'Copy'),
        );
    }

    return shape('figure', { className: ['terminal'] }, [
        shape('header', { className: ['terminal__bar'] }, bar),
        shape('pre', { className: ['terminal__body'], tabIndex: 0 }, [
            shape('code', { className: ['terminal__code'] }, body),
        ]),
    ]);
}

// Renders a ```terminal fenced block as a shell session: lines beginning
// with a prompt glyph are commands, everything else is output. Runs before
// remark-code-shell so these fences aren't also turned into code blocks.
export const remarkTerminal: Plugin<[], Root> = () => {
    return (tree) => {
        const nodes: Array<{ node: Code; parent: Parent; index: number }> = [];
        visit(tree, 'code', (node, index, parent) => {
            if (!parent || typeof index !== 'number') return;
            if (!node.lang || !TERMINAL_LANGS.has(node.lang.toLowerCase())) return;
            nodes.push({ node, parent, index });
        });

        for (const { node, parent, index } of nodes) {
            (parent.children as unknown[])[index] = renderTerminal(node);
        }
    };
};

export default remarkTerminal;
