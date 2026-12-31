import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';

const brotliAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

export async function compress(bytes: Uint8Array, encoding: 'br' | 'gzip'): Promise<Buffer> {
    switch (encoding) {
        case 'br':
            return brotliAsync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } });
        case 'gzip': {
            const result = await gzipAsync(bytes, { level: 9 });
            result[9] = 0xff; // Normalize the OS marker across build hosts.

            return result;
        }
    }
}
