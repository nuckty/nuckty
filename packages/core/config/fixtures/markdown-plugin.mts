/** Compile and run as a consumer against the installed archive. */
import assert from 'node:assert/strict';
import { createMarkdown, type NucktyEnv } from '@nuckty/core';
import type { Root } from 'mdast';
import type { Plugin } from 'unified';
import parse from 'remark-parse';
import gfm from 'remark-gfm';
import directive from 'remark-directive';
import { VFile } from 'vfile';
import { VFileMessage } from 'vfile-message';

export const source = '# OLD\n\n~a~ ~~b~~ :note[x]\n';

// Reattaching a second copy of any built-in would undo part of this dialect.
const dialect: Plugin<[], Root> = function () {
    const parser = this.parser;
    assert.ok(parser);
    this.parser = (text, file) => parser(text.replace('OLD', 'NEW'), file);
    this.data('micromarkExtensions', []);
    this.data('fromMarkdownExtensions', []);
    gfm.call(this, { singleTilde: false });
};

const inspect: Plugin<[], Root> = function () {
    assert.deepEqual(this.attachers.map(([fn]) => fn), [parse, gfm, directive, dialect, inspect]);

    return (tree, file) => {
        const [heading, paragraph] = tree.children;
        assert.ok(file instanceof VFile);
        const message = file.message('checked', heading);
        assert.ok(message instanceof VFileMessage);
        assert.equal(message.line, 1);
        assert.ok(heading.type === 'heading' && heading.children[0].type === 'text');
        assert.ok(paragraph.type === 'paragraph');
        assert.deepEqual(paragraph.children.map(node => node.type), ['text', 'delete', 'text']);
        heading.children[0].value += ` ${message.reason}`;
    };
};

export function register(env: NucktyEnv): void {
    for (const plugin of [dialect, parse, gfm, directive, inspect, inspect]) {
        env.markdown.use(plugin);
    }
    env.document.register(({ page }) => {
        const direct = createMarkdown({ remarkPlugins: env.markdown.list() });
        const result = direct.render(source);
        assert.deepEqual(direct.render(source), result);
        assert.deepEqual(page.tree, result.tree);
        assert.deepEqual(page.headings, result.headings);

        return { tag: 'main', content: result.tree };
    });
}
