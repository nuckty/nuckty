import { render } from '../bem/render.js';
import { Templates } from '../bem/templates.js';
import { runWithTemplates } from '../bem/template-context.js';
import type { BEMTree } from '../bem/types.js';
import markdownTemplates from '../markdown/templates.js';

export function documentTemplates(): Templates {
    const templates = new Templates();
    runWithTemplates(templates, markdownTemplates);

    return templates;
}

export function renderDocument(tree: BEMTree, templates: Templates): string {
    return render(tree, { templates, document: true });
}
