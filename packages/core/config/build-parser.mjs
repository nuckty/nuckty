/** Keep the synchronous parser's ESM graph private, including transitive dependencies. */
import { build } from 'esbuild';
import { isBuiltin } from 'node:module';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const output = 'dist/markdown/standalone.js';
const { metafile } = await build({
    entryPoints: ['src/markdown/standalone.ts'],
    outfile: output,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node24',
    minifySyntax: true,
    minifyWhitespace: true,
    sourcemap: true,
    sourcesContent: false,
    metafile: true,
});

for (const dependency of metafile.outputs[output].imports) {
    if (!isBuiltin(dependency.path)) {
        throw new Error(`External import in the synchronous parser: ${dependency.path}`);
    }
}

// Read the licenses from the exact installations esbuild resolved, including nested versions.
const notices = new Set();
const roots = new Set();

for (const input of Object.keys(metafile.inputs)) {
    if (input === 'src/markdown/parser.ts' || input === 'src/markdown/standalone.ts') {
        continue;
    }
    const root = input.match(/^.*node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0];

    if (!root) {
        throw new Error(`Unexpected parser input: ${input}`);
    }
    roots.add(root);
}
for (const root of roots) {
    const { name, version, license } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    const files = readdirSync(root).sort().filter(file => /^(licen[cs]e|notice|copyright)\b/i.test(file));

    if (license !== 'MIT' || !files.some(file => /^licen/i.test(file))) {
        throw new Error(`Review license notices for ${name}@${version}`);
    }
    const text = files.map(file => readFileSync(join(root, file), 'utf8')).join('\n');

    if (!text.includes('Copyright') || !text.includes('Permission is hereby granted') || !text.includes('SOFTWARE IS PROVIDED')) {
        throw new Error(`Incomplete license for ${name}@${version}`);
    }
    notices.add(`${name}@${version}\n\n${text}`);
}
writeFileSync('dist/markdown/NOTICES.txt', [...notices].sort().join('\n'));
