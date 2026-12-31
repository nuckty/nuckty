import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkDirective from 'remark-directive';
import type { MarkdownOptions } from './remark.js';

export { toString } from 'mdast-util-to-string';

export function processor(plugins: MarkdownOptions['remarkPlugins']) {
    return unified()
        .use(remarkParse)
        .use(remarkGfm)
        .use(remarkDirective)
        .use(plugins ?? []);
}
