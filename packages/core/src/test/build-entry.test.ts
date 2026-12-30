/**
 * Direct in-process tests for `src/build.ts` (`runBuild`) — covers the build
 * entry point (config load → resolve target(s) → load extensions → register
 * stages → run pipeline → emit) without spawning a child process. Runs
 * `runBuild` against an isolated temp consumer so the source lines of
 * `build.ts` are exercised under coverage; the CLI build/command tests cover
 * the same entry point end-to-end as black-box child-process behavior.
 *
 * @module test/build-entry
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readdir, writeFile, rm, readFile, access, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { runBuild } from './helpers/build.js';
import { linkNuckty } from './helpers/link.js';

/** Build a temp consumer with one target, content, a block, and a document handler. */
async function makeConsumer(opts: { secondTarget?: boolean } = {}): Promise<string> {
    const dir = await mkdtemp(path.join(tmpdir(), 'nuckty-build-entry-'));
    await linkNuckty(dir);
    await mkdir(path.join(dir, 'config'), { recursive: true });
    await mkdir(path.join(dir, 'content'), { recursive: true });
    await mkdir(path.join(dir, 'blocks', 'page'), { recursive: true });
    await mkdir(path.join(dir, 'ext'), { recursive: true });
    // No "type": "module" — bemdecl .js uses module.exports (CJS).
    await writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: 'consumer' }));
    const targets = opts.secondTarget
        ? `default: { configDir: 'config/', outDir: 'site/' }, extra: { configDir: 'config/', outDir: 'site-extra/' }`
        : `default: { configDir: 'config/', outDir: 'site/' }`;
    await writeFile(path.join(dir, 'config', 'config-nuckty.ts'),
        `import { defineNucktyConfig } from '@nuckty/core';\n` +
        `export default defineNucktyConfig({\n` +
        `  targets: { ${targets} },\n` +
        `  ext: ['./ext/doc.mjs'],\n` +
        `});\n`);
    await writeFile(path.join(dir, 'config', 'site.json'), JSON.stringify({
        baseUrl: 'https://example.com', rootTitle: 'Fixture',
        githubRawBase: null, bundles: ['page'],
    }));
    await writeFile(path.join(dir, 'config', 'levels.json'), JSON.stringify(['content', 'blocks']));
    await writeFile(path.join(dir, 'config', 'sitemap.yml'), 'sitemap:\n  - Home [/, index.md]\n');
    await writeFile(path.join(dir, 'content', 'index.md'), '# Home\n\nWelcome.\n');
    await writeFile(path.join(dir, 'blocks', 'page', 'page.bemdecl.js'), 'module.exports = ["page"];\n');
    await writeFile(path.join(dir, 'blocks', 'page', 'page.nu.ts'),
        `import { block } from '@nuckty/core';\nexport default function templates() { block('page')({ tag: 'div' }); }\n`);
    await writeFile(path.join(dir, 'blocks', 'page', 'page.css'), '.page{color:red}\n');
    await writeFile(path.join(dir, 'ext', 'doc.mjs'),
        `export function register(env) {\n` +
        `  env.document.register((data) => ({ tag: 'html', content: [{ tag: 'body', content: data.content }] }));\n` +
        `}\n`);
    return dir;
}

test('runBuild: builds the default target in-process and writes site/html/index.html', async () => {
    const dir = await makeConsumer();
    try {
        await runBuild({ command: 'build', cwd: dir });
        const html = await readFile(path.join(dir, 'site', 'html', 'index.html'), 'utf8');
        assert.match(html, /<h1[^>]*>/, 'heading rendered');
        assert.match(html, /Home/, 'page title content present');
        assert.ok(await exists(path.join(dir, 'site', 'manifest.json')), 'manifest written');
        assert.ok(await exists(path.join(dir, '.build', 'sitemap.json')), 'sitemap artifact written');
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test('runBuild: builds a named target when target is specified', async () => {
    const dir = await makeConsumer({ secondTarget: true });
    try {
        await runBuild({ command: 'build', target: 'extra', cwd: dir });
        assert.ok(await exists(path.join(dir, 'site-extra', 'html', 'index.html')), 'named target output written');
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test('runBuild: builds all targets when no target is specified', async () => {
    const dir = await makeConsumer({ secondTarget: true });
    try {
        await runBuild({ command: 'build', cwd: dir });
        assert.ok(await exists(path.join(dir, 'site', 'html', 'index.html')), 'default target built');
        assert.ok(await exists(path.join(dir, 'site-extra', 'html', 'index.html')), 'extra target built');
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test('runBuild: throws on an unknown target name', async () => {
    const dir = await makeConsumer();
    try {
        await assert.rejects(() => runBuild({ command: 'build', target: 'ghost', cwd: dir }), /unknown target "ghost"/);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test('runBuild: a missing document handler rejects with an actionable message', async () => {
    const dir = await makeConsumer();
    try {
        // Remove the document extension from the config.
        await writeFile(path.join(dir, 'config', 'config-nuckty.ts'),
            `import { defineNucktyConfig } from '@nuckty/core';\n` +
            `export default defineNucktyConfig({ targets: { default: { configDir: 'config/', outDir: 'site/' } } });\n`);
        await assert.rejects(() => runBuild({ command: 'build', cwd: dir }), /document handler/i);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

/** Promise-based exists check. */
async function exists(p: string): Promise<boolean> {
    try { await access(p); return true; } catch { return false; }
}

/** Source-only consumer: no compiled package or external content is needed. */
async function makeSourceConsumer(): Promise<string> {
    const dir = await mkdtemp(path.join(tmpdir(), 'nuckty-source-build-'));
    await mkdir(path.join(dir, 'config'));
    await writeFile(path.join(dir, 'package.json'), '{"type":"module"}');
    await writeFile(path.join(dir, 'document.mjs'), 'export default env => env.document.register(data => ({tag:"html",content:data.content}));');
    return dir;
}

async function targetFiles(dir: string, configDir: string, contentDir: string, title: string): Promise<void> {
    await mkdir(path.join(dir, configDir), { recursive: true });
    await mkdir(path.join(dir, contentDir), { recursive: true });
    await writeFile(path.join(dir, configDir, 'site.json'), JSON.stringify({ bundles: [], logPrefix: title }));
    await writeFile(path.join(dir, configDir, 'levels.json'), JSON.stringify([contentDir]));
    await writeFile(path.join(dir, configDir, 'sitemap.yml'), 'sitemap:\n  - Home [/, index.md]\n');
    await writeFile(path.join(dir, contentDir, 'index.md'), `# ${title}\n`);
}

test('runBuild: custom config, content and symlink aliases are rejected before clean', async () => {
    for (const scenario of ['config', 'content', 'alias']) {
        const dir = await makeSourceConsumer();
        try {
            await targetFiles(dir, 'custom-config', 'custom-content', 'keep');
            const inputDir = scenario === 'config' ? 'custom-config' : 'custom-content';
            await writeFile(path.join(dir, inputDir, 'sentinel'), 'keep');
            let outDir = inputDir;
            if (scenario === 'alias') {
                await symlink(dir, path.join(dir, 'alias'));
                outDir = `alias/${inputDir}`;
            }
            await writeFile(path.join(dir, 'config/config-nuckty.ts'), `export default ${JSON.stringify({
                targets: { default: { configDir: 'custom-config', outDir } }, ext: ['./document.mjs'],
            })};`);
            await assert.rejects(runBuild({ cwd: dir, command: 'build' }), /overlaps/);
            assert.equal(await readFile(path.join(dir, inputDir, 'sentinel'), 'utf8'), 'keep');
            assert.equal(await exists(path.join(dir, '.build')), false);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    }
});

test('runBuild: sibling outputs use target content and refresh snapshots between builds', async () => {
    const dir = await makeSourceConsumer();
    try {
        await targetFiles(dir, 'config', 'wrong-content', 'Wrong');
        await targetFiles(dir, 'config-ru', 'content-ru', 'Russian');
        await targetFiles(dir, 'config-en', 'content-en', 'English');
        await writeFile(path.join(dir, 'config/config-nuckty.ts'), `export default ${JSON.stringify({
            targets: { ru: { configDir: 'config-ru', outDir: 'dist/ru' }, en: { configDir: 'config-en', outDir: 'dist/en' } },
            ext: ['./document.mjs'],
        })};`);
        await runBuild({ cwd: dir, command: 'build' });
        const ru = await readFile(path.join(dir, 'dist/ru/html/index.html'), 'utf8');
        const en = await readFile(path.join(dir, 'dist/en/html/index.html'), 'utf8');
        assert.match(ru, /Russian/);
        assert.doesNotMatch(ru, /English|Wrong/);
        assert.match(en, /English/);
        assert.doesNotMatch(en, /Russian|Wrong/);
        assert.match(await readFile(path.join(dir, '.build/nginx.conf'), 'utf8'), /English_access/);
        await targetFiles(dir, 'config-en', 'changed-content', 'Changed');
        await runBuild({ cwd: dir, command: 'build', target: 'en' });
        assert.match(await readFile(path.join(dir, 'dist/en/html/index.html'), 'utf8'), /Changed/);
        assert.match(await readFile(path.join(dir, '.build/nginx.conf'), 'utf8'), /Changed_access/);
        assert.equal(await readFile(path.join(dir, 'dist/ru/html/index.html'), 'utf8'), ru);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test('runBuild: hosting hooks modify generated config before manifest, after extension emit', async () => {
    const dir = await makeSourceConsumer();
    try {
        await targetFiles(dir, 'config', 'content', 'Home');
        await writeFile(path.join(dir, 'hosting.mjs'), `import fs from 'node:fs/promises'; import path from 'node:path';
export default function(env) {
    env.pipeline.registerStage('extra', async ctx => fs.writeFile(path.join(ctx.outDir, 'extra.txt'), 'extra artifact'), {phase:'emit'});
    env.pipeline.after('htaccess', async ctx => fs.appendFile(path.join(ctx.outDir, '.htaccess'), '\\nRewriteRule ^adb$ /common/adb [R=302,L]\\n'));
}`);
        await writeFile(path.join(dir, 'config/config-nuckty.ts'), `export default {targets:{default:{configDir:'config',outDir:'site'}},ext:['./document.mjs','./hosting.mjs']};`);
        await runBuild({ cwd: dir, command: 'build' });
        const bytes = await readFile(path.join(dir, 'site/.htaccess'));
        assert.match(bytes.toString(), /RewriteRule \^adb\$/);
        const manifest = JSON.parse(await readFile(path.join(dir, 'site/manifest.json'), 'utf8')) as Record<string, { hash: string; size: number }>;
        assert.deepEqual(manifest['.htaccess'], { hash: createHash('md5').update(bytes).digest('hex').slice(0, 16), size: bytes.length });
        assert.ok(manifest['extra.txt']);
        assert.ok(manifest['brotli/extra.txt.br']);
        assert.ok(manifest['gzip/extra.txt.gz']);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test('runBuild rejects an empty loaded target set before cleanup', async () => {
    const dir = await makeConsumer();

    try {
        await mkdir(path.join(dir, 'site'));
        await writeFile(path.join(dir, 'site/keep.txt'), 'KEEP');
        await writeFile(path.join(dir, 'config/config-nuckty.ts'), "import { defineNucktyConfig } from '@nuckty/core'; const config = defineNucktyConfig({targets:{main:{configDir:'config',outDir:'site'}}}); config.targets = {}; export default config;");
        await assert.rejects(runBuild({ command: 'build', cwd: dir }), /requires at least one target/);
        assert.equal(await readFile(path.join(dir, 'site/keep.txt'), 'utf8'), 'KEEP');
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test('mixed output resolves imported CSS before merging, preserves variants and validates hashes', async () => {
    const dir = await makeConsumer();
    const out = path.join(dir, 'pages');
    const write = (file: string, body: string) => writeFile(path.join(dir, file), body);
    try {
        await write('config/config-nuckty.ts', `export default { targets: {
            main: { configDir: 'config', outDir: 'site' },
            pages: { configDir: 'config', outDir: 'pages', host: 'example.org', output: { type: 'static' } }
        }, ext: ['./ext/doc.mjs'] };`);
        await write('config/sitemap.yml', 'sitemap:\n  - Home [/, index.md]\n  - Intro [/a/b, intro.md]\n  - Error [/404, 404.md]\n');
        await write('content/intro.md', '# Intro\n\n[Home](index.md)\n\n![image](x.png)\n');
        await write('content/404.md', '# Missing\n');
        await write('content/index.md', '[Intro](intro.md?q#intro)\n');
        await write('config/robots.txt', 'User-agent: *');
        await write('content/x.png', 'original');
        await write('content/x.avif', 'variant');
        await write('blocks/page/page.js', 'document.title = "Ready";');
        await write('blocks/page/page.css', '@import "./sub/style.css"; .one{background:url(./x.svg?q#icon)}');
        await mkdir(path.join(dir, 'blocks/page/sub'));
        await write('blocks/page/sub/style.css', '.two{background:url(./x.svg)}');
        for (const name of ['page', 'page/sub']) {
            await write(`blocks/${name}/x.svg`, `<svg>${name}</svg>`);
        }
        await runBuild({ command: 'build', target: 'pages', cwd: dir });
        const names = await readdir(out);
        const css = await readFile(path.join(out, names.find(name => name.endsWith('.css'))!), 'utf8');
        const images = names.filter(name => name.endsWith('.svg'));
        assert.equal(images.length, 2);
        assert.ok(images.every(name => css.includes(name)));
        for (const name of images) {
            const body = await readFile(path.join(out, name), 'utf8');
            const expected = createHash('md5').update(body).digest('hex').slice(0, 16);
            assert.equal(name, `${expected}.svg`);
            assert.ok(css.includes(`${name}?q#icon`) === (body === '<svg>page</svg>'));
        }
        assert.ok(css.includes('?q#icon'));
        const image = names.find(name => name.endsWith('.png'))!;
        assert.equal(await readFile(path.join(out, image.replace('.png', '.avif')), 'utf8'), 'variant');
        assert.ok((await readFile(path.join(out, 'a/b/index.html'), 'utf8')).includes(`../../${image}`));
        assert.match(await readFile(path.join(out, 'index.html'), 'utf8'), /a\/b\/\?q#intro/);
        assert.ok(!names.includes('manifest.json'));
        await write('blocks/page/page.css', '.one{background:url(missing.png)}');
        await assert.rejects(runBuild({ command: 'build', target: 'pages', cwd: dir }), /missing.png/);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test('both portable bundles hash image-set strings in custom properties and var fallbacks', async t => {
    const dir = await makeConsumer();
    t.after(() => rm(dir, { recursive: true, force: true }));
    const svg = '<svg><title>mark</title></svg>';
    const hash = createHash('md5').update(svg).digest('hex').slice(0, 16);
    await writeFile(path.join(dir, 'config/config-nuckty.ts'), `export default { targets: {
        pages: { configDir: 'config', outDir: 'pages', output: { type: 'static' } },
        disk: { configDir: 'config', outDir: 'disk', output: { type: 'static-index' } }
    }, ext: ['./ext/doc.mjs'] };`);
    await writeFile(path.join(dir, 'blocks/page/mark.svg'), svg);
    await writeFile(path.join(dir, 'blocks/page/page.css'), `body{--bg:image-set("./mark.svg" 1x);background-image:var(--bg)}
        p{background-image:var(--bg,image-set("./mark.svg" 1x,linear-gradient(red,blue) 2x))}`);
    await runBuild({ command: 'build', cwd: dir });
    for (const name of ['pages', 'disk']) {
        const out = path.join(dir, name);
        const file = (await readdir(out)).find(filename => filename.endsWith('.css'))!;
        const css = await readFile(path.join(out, file), 'utf8');
        assert.equal(css.split(`${hash}.svg`).length, 3, css);
        assert.doesNotMatch(css, /mark\.svg/);
        assert.match(css, /linear-gradient/);
        assert.equal(await readFile(path.join(out, `${hash}.svg`), 'utf8'), svg);
    }
});

test('a server-only hook on the last target rejects before cleaning the first', async () => {
    const dir = await makeConsumer();
    try {
        await mkdir(path.join(dir, 'site'));
        await writeFile(path.join(dir, 'site/keep'), 'keep');
        await writeFile(path.join(dir, 'config/config-nuckty.ts'), `export default { targets: {
            old: { configDir: 'config', outDir: 'site' },
            pages: { configDir: 'config', outDir: 'pages', output: { type: 'static' } }
        }, ext: ['./ext/doc.mjs'] };`);
        await writeFile(path.join(dir, 'ext/doc.mjs'), `export function register(env) { env.pipeline.after('compression', () => {}); }`);
        await assert.rejects(runBuild({ command: 'build', cwd: dir }), /compression/);
        assert.equal(await readFile(path.join(dir, 'site/keep'), 'utf8'), 'keep');
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

for (const [name, change, message] of [
    ['extra file', `writeFile(join(ctx.outDir, 'manifest.json'), '{}')`, /Unexpected static artifact/],
    ['deleted page', `unlink(join(ctx.outDir, 'index.html'))`, /Missing static artifacts/],
    ['changed page', `writeFile(join(ctx.outDir, 'index.html'), 'broken')`, /hash mismatch/],
    ['changed video', `writeFile(join(ctx.outDir, ctx.store.videoHash['film.mp4']), 'broken')`, /hash mismatch/],
    ['changed image', `writeFile(join(ctx.outDir, ctx.store.imageMapping['x.png']), 'broken')`, /hash mismatch/],
] as const) {
    test(`static integrity rejects ${name} after emit`, async () => {
        const dir = await makeConsumer();
        try {
            await writeFile(path.join(dir, 'config/config-nuckty.ts'), `export default { targets: {
                pages: { configDir: 'config', outDir: 'pages', output: { type: 'static' } }
            }, ext: ['./ext/doc.mjs', './ext/change.mjs'] };`);
            await mkdir(path.join(dir, 'external/movies'), { recursive: true });
            await writeFile(path.join(dir, 'external/movies/film.mp4'), 'original');
            await writeFile(path.join(dir, 'content/x.png'), 'source');
            await writeFile(path.join(dir, 'ext/change.mjs'), `import { writeFile, unlink } from 'node:fs/promises';
                import { join } from 'node:path';
                export function register(env) { env.pipeline.after('html', ctx => ${change}); }`);
            await assert.rejects(runBuild({ command: 'build', cwd: dir }), message);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
}

for (const type of ['static', 'static-index'] as const) {
    test(`${type} preserves variables and hashes URL and string candidates in image-set`, async t => {
        const dir = await makeConsumer();
        t.after(() => rm(dir, { recursive: true, force: true }));
        const svg = '<svg><title>mark</title></svg>';
        const image = `${createHash('md5').update(svg).digest('hex').slice(0, 16)}.svg`;
        await writeFile(path.join(dir, 'config/config-nuckty.ts'), `export default { targets: {
            pages: { configDir: 'config', outDir: 'pages', output: { type: '${type}' } }
        }, ext: ['./ext/doc.mjs'] };`);
        await writeFile(path.join(dir, 'blocks/page/mark.svg'), svg);
        await writeFile(path.join(dir, 'blocks/page/page.css'), `body{--bg:url(./mark.svg);background-image:image-set(var(--bg) 1x)}
            p{--c:red;background-image:image-set(linear-gradient(var(--c),blue) 1x)}
            a{--dpi:1x;background-image:image-set(url(./mark.svg#scale) var(--dpi))}
            b{background-image:image-set(var(--bg) 1x,"./mark.svg#mixed" type("image/svg+xml") 2x)}
            i{background-image:-webkit-image-set(var(--missing,"./mark.svg#fallback") 1x)}
            em{content:"./literal.svg"}`);
        await runBuild({ command: 'build', cwd: dir });
        const out = path.join(dir, 'pages');
        const file = (await readdir(out)).find(filename => filename.endsWith('.css'))!;
        const css = await readFile(path.join(out, file), 'utf8');

        assert.doesNotMatch(css, /mark\.svg/);
        for (const part of [`url(${image})`, `${image}#scale`, `${image}#mixed`, `${image}#fallback`, 'image-set(var(--bg) 1x)',
            'linear-gradient(var(--c)', 'var(--dpi)', 'image/svg+xml', './literal.svg']) {
            assert.ok(css.includes(part), css);
        }
        assert.equal(await readFile(path.join(out, image), 'utf8'), svg);
    });

    test(`${type} resolves normalized imported CSS against its own level before basename fallback`, async () => {
        const dir = await makeConsumer();
        const write = (file: string, text: string) => writeFile(path.join(dir, file), text);
        try {
            await write('config/config-nuckty.ts', `export default { targets: {
                pages: { configDir: 'config', outDir: 'pages', output: { type: '${type}' } }
            }, ext: ['./ext/doc.mjs'] };`);
            await mkdir(path.join(dir, 'content/themes'));
            await write('blocks/page/page.css', '@import "../../content/themes/theme.css";');
            await write('content/themes/theme.css', '.a{background:url(./x.svg)}');
            await write('content/x.svg', '<svg>wrong</svg>');
            const bytes = '<svg>correct</svg>';
            const name = `${createHash('md5').update(bytes).digest('hex').slice(0, 16)}.svg`;
            await write('content/themes/x.svg', bytes);
            const out = path.join(dir, 'pages');
            const build = async () => {
                await runBuild({ command: 'build', target: 'pages', cwd: dir });
                const file = (await readdir(out)).find(item => item.endsWith('.css'))!;
                const css = await readFile(path.join(out, file), 'utf8');
                assert.ok(css.includes(name), css);
                assert.equal(await readFile(path.join(out, name), 'utf8'), bytes);

                return css;
            };
            await build();
            await write('content/themes/theme.css', '.a{background:url(" \u0001./x.\tsvg?q=%20 ")}.b{background:url(" https://example.org/a%20b.svg ")}');
            const css = await build();
            assert.ok(css.includes(`${name}?q=%20`));
            assert.ok(css.includes('https://example.org/a%20b.svg'));

            const block = '<svg>block</svg>';
            const blockName = `${createHash('md5').update(block).digest('hex').slice(0, 16)}.svg`;
            await write('blocks/page/x.svg', block);
            await write('blocks/page/page.css', '@import "../../content/themes/theme.css"; .a{background:url(../../content/themes/x.svg?q#theme)}');
            await write('content/themes/theme.css', '.b{background:url(../../blocks/page/x.svg#block)}');
            const crossLevel = await build();
            assert.ok(crossLevel.includes(`${name}?q#theme`), crossLevel);
            assert.ok(crossLevel.includes(`${blockName}#block`), crossLevel);
            assert.equal(await readFile(path.join(out, blockName), 'utf8'), block);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
}
