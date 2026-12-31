import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';
import { registerTemplates } from './bem/template-context.js';
import type { BEMTree } from './bem/types.js';
import { documentTemplates, renderDocument } from './document/render.js';

// Template imports are redirected here when preparing the registration module.
export { registerTemplateModule } from './bem/template-context.js';
export { block } from './bem/api.js';
export { attributes, b } from './bem/compose.js';

export type Register = () => void | Promise<void>;
export type Encoding = 'identity' | 'br' | 'gzip';

export async function createRenderer(register: Register) {
    const templates = documentTemplates();
    await registerTemplates(templates, register);

    return { renderDocument: (tree: BEMTree) => renderDocument(tree, templates) };
}

const brotliAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

export async function encode(bytes: Uint8Array, encoding: Encoding): Promise<Buffer> {
    switch (encoding) {
        case 'identity':
            return Buffer.from(bytes);
        case 'br':
            return brotliAsync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } });
        case 'gzip': {
            const result = await gzipAsync(bytes, { level: 9 });
            result[9] = 0xff; // Normalize the OS marker across build hosts.

            return result;
        }
        default:
            throw new Error(`Unsupported encoding: ${encoding}`);
    }
}
