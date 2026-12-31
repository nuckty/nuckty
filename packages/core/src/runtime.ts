import { registerTemplateModule, registerTemplates } from './bem/template-context.js';
import type { BEMTree } from './bem/types.js';
import { documentTemplates, renderDocument } from './document/render.js';

export type Register = (load: typeof registerTemplateModule) => void | Promise<void>;
export type Encoding = 'identity' | 'br' | 'gzip';

export async function createRenderer(register: Register) {
    const templates = documentTemplates();
    await registerTemplates(templates, () => register(registerTemplateModule));

    return { renderDocument: (tree: BEMTree) => renderDocument(tree, templates) };
}

export async function encode(bytes: Uint8Array, encoding: Encoding): Promise<Buffer> {
    switch (encoding) {
        case 'identity':
            return Buffer.from(bytes);
        case 'br':
        case 'gzip':
            return (await import('./document/compress.js')).compress(bytes, encoding);
        default:
            throw new Error(`Unsupported encoding: ${encoding}`);
    }
}
