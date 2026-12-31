import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { type DocumentManifest, prepareAssets, prepareDocument, prepareTemplates, resolveDocumentPlan } from '../index.js';
import { block, createRenderer, encode } from '../runtime.js';
import { linkNuckty } from './helpers/link.js';

test('renderer closes inherited contexts and saved selectors on success and failure', async () => {
    for (const fail of [false, true]) {
        let saved: ReturnType<typeof block>;
        let late!: Promise<void>;
        const pending = createRenderer(async () => {
            saved = block('card');
            await Promise.resolve();
            saved({ tag: 'p' });
            late = new Promise<void>(resolve => setImmediate(resolve)).then(() => {
                assert.throws(() => block('card')({ tag: 'strong' }), /loading templates/);
            });

            if (fail) {
                throw new Error('registration failed');
            }
        });
        if (fail) {
            await assert.rejects(pending, /registration failed/);
        } else {
            await pending;
        }
        await late;
        await createRenderer(() => {
            assert.throws(() => saved({ tag: 'strong' }), /loading templates/);
            assert.throws(() => saved.elem('x').wrap(() => ({ tag: 'span' })), /loading templates/);
        });
        if (!fail) {
            assert.equal((await pending).renderDocument({ block: 'card' }), '<!doctype html><p class=card></p>\n\n');
        }
    }
});

test('synchronous registration closes before detached microtasks run', async () => {
    let late!: Promise<void>;
    const renderer = await createRenderer(() => {
        const saved = block('note').mod('active');
        late = Promise.resolve().then(() => {
            assert.throws(() => saved({ tag: 'aside' }), /loading templates/);
            assert.throws(() => block('note'), /loading templates/);
        });
    });
    await late;
    assert.doesNotMatch(renderer.renderDocument({ block: 'note', mods: { active: true } }), /aside/);
});

test('settlement revokes selectors and inherited operations before the first queued reaction', async () => {
    for (const fail of [false, true]) {
        const attempts: string[] = [];
        const pending = createRenderer(async () => {
            const saved = block('card');
            const { wrap } = saved;
            await Promise.resolve();
            await new Promise<void>(resolve => setImmediate(resolve));
            saved({ tag: 'article' });
            queueMicrotask(() => {
                for (const add of [() => saved({ tag: 'strong' }), () => saved.mod('old'),
                    () => wrap(() => ({ tag: 'b' })), () => block('card')({ tag: 'strong' })]) {
                    try {
                        add();
                        attempts.push('accepted');
                    } catch (error) {
                        attempts.push(String(error));
                    }
                }
            });

            if (fail) {
                throw new Error('registration failed');
            }
        });

        if (fail) {
            await assert.rejects(pending, /registration failed/);
        } else {
            assert.match((await pending).renderDocument({ block: 'card' }), /<article /);
        }
        assert.equal(attempts.length, 4);
        for (const attempt of attempts) {
            assert.match(attempt, /loading templates/);
        }
    }
});

test('a newly created promise can adopt work and closes immediately upon settlement', async () => {
    let resume!: () => void;
    const gate = new Promise<void>(resolve => { resume = resolve; });
    let late!: Promise<void>;
    const pending = createRenderer(() => {
        const saved = block('card');
        const work = gate.then(() => saved({ tag: 'article' }));
        const result = new Promise<void>(resolve => resolve(work));
        late = result.then(() => {
            assert.throws(() => saved({ tag: 'strong' }), /loading templates/);
        });

        return result;
    });
    resume();
    assert.match((await pending).renderDocument({ block: 'card' }), /<article /);
    await late;
});

test('returning a previously created promise closes access on return but preserves errors', async () => {
    for (const prior of [Promise.resolve(), Promise.reject(new Error('prior failure'))]) {
        let late!: Promise<void>;
        const pending = createRenderer(() => {
            const saved = block('card');
            late = Promise.resolve().then(() => {
                assert.throws(() => saved({ tag: 'strong' }), /loading templates/);
                assert.throws(() => block('card'), /loading templates/);
            });

            return prior;
        });
        await prior.then(() => pending, () => assert.rejects(pending, /prior failure/));
        await late;
    }
});

test('plain Node plans CLI configs with missing .js imports but prefers real JavaScript', async t => {
    const cwd = await mkdtemp(path.join(tmpdir(), 'nuckty-plan-'));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    await linkNuckty(cwd);
    await mkdir(path.join(cwd, 'config'));
    await writeFile(path.join(cwd, 'package.json'), '{"type":"module"}');
    await writeFile(path.join(cwd, 'config/site.json'), '{"bundles":[]}');
    await writeFile(path.join(cwd, 'config/levels.json'), '[]');
    await writeFile(path.join(cwd, 'config/config-nuckty.ts'), `import targets from './targets.js'; export default { targets, ext: ['./config/ext.ts'] };`);
    await writeFile(path.join(cwd, 'config/ext.ts'), `import levels from './levels-helper.js'; export function register(env) { env.levels.add(levels.blocks); }`);
    await writeFile(path.join(cwd, 'config/levels-helper.ts'), `enum Level { blocks = 'blocks' } export default Level;`);
    for (const ext of ['ts', 'js']) {
        await writeFile(path.join(cwd, `config/targets.${ext}`), `export default { main: { configDir:'config', outDir:'${ext}' } };`);
        const output = execFileSync(process.execPath, ['--no-experimental-strip-types', '--input-type=module', '-e', `
            import { resolveDocumentPlan } from '@nuckty/core';
            const plan = await resolveDocumentPlan({ cwd: process.cwd(), target: 'main' });
            process.stdout.write([plan.target.outDir, ...plan.levels].join(':'));
            const { default: assert } = await import('node:assert/strict');
            await assert.rejects(import('./config/levels-helper.ts?fresh'), { code: 'ERR_UNKNOWN_FILE_EXTENSION' });
        `], { cwd, encoding: 'utf8', stdio: 'pipe' });
        assert.equal(output, `${ext}:blocks`);
    }
});

test('overlapping asynchronous registrations keep their own declarations', async () => {
    const tags = ['article', 'section'];
    const renderers = await Promise.all(tags.map(tag => createRenderer(async () => {
        await new Promise<void>(resolve => setImmediate(resolve));
        block('card')({ tag });
    })));

    for (const [i, renderer] of renderers.entries()) {
        const tag = tags[i];
        assert.equal(renderer.renderDocument({ block: 'card' }), `<!doctype html><${tag} class=card></${tag}>\n\n`);
    }
});

test('byte encoders match the static build settings', async () => {
    const bytes = new TextEncoder().encode('Часы'.repeat(200));
    const gzip = gzipSync(bytes, { level: 9 });
    gzip[9] = 255;
    assert.deepEqual(await encode(bytes, 'gzip'), gzip);
    assert.deepEqual(await encode(bytes, 'br'), brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }));
    assert.deepEqual(await encode(bytes, 'identity'), Buffer.from(bytes));
    await assert.rejects(() => Reflect.apply(encode, null, [bytes, 'unknown']), /Unsupported encoding/);
});

test('joint preparation preflights aliases, waits for both branches and publishes only a complete release', async t => {
    const cwd = await mkdtemp(path.join(tmpdir(), 'nuckty-release-'));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    await linkNuckty(cwd);
    await mkdir(path.join(cwd, 'config'));
    await mkdir(path.join(cwd, 'blocks/card'), { recursive: true });
    const write = (file: string, text: string) => writeFile(path.join(cwd, file), text);
    await write('config/site.json', '{"bundles":["card"]}');
    await write('config/levels.json', '["blocks"]');
    await write('blocks/card/card.bemdecl.js', "module.exports = ['card'];");
    await write('blocks/card/card.nu.ts', 'invalid template');
    await write('blocks/card/card.js', 'globalThis.ready = true;');
    await symlink(cwd, path.join(cwd, 'alias'), 'dir');
    const plan = await resolveDocumentPlan({ cwd });
    const dirs = { releaseDir: 'release' };
    await symlink('missing', path.join(cwd, 'dangling'));
    await mkdir(path.join(cwd, 'empty'));
    const before = await readdir(cwd);
    for (const privateDir of ['public', 'public/private', 'alias/public/private', '.']) {
        await assert.rejects(prepareAssets(plan, { publicDir: 'public', privateDir }), /separate/);
        assert.deepEqual(await readdir(cwd), before);
    }
    for (const releaseDir of ['alias', 'dangling', 'empty', 'config/site.json']) {
        await assert.rejects(prepareDocument(plan, { releaseDir }), /new output/);
    }
    await assert.rejects(prepareDocument(plan, dirs), /card.nu.ts/);
    assert.deepEqual(await readdir(cwd), before);
    await write('blocks/card/card.nu.ts', 'export default function templates() {}');
    await write('blocks/card/card.js', 'invalid script');
    await assert.rejects(prepareDocument(plan, dirs), /bundling/);
    assert.deepEqual(await readdir(cwd), before);
    await write('blocks/card/card.js', 'globalThis.ready = true;');
    const results = await Promise.allSettled([prepareDocument(plan, dirs), prepareDocument(plan, dirs)]);
    const success = results.find(result => result.status === 'fulfilled');
    assert.ok(success);
    assert.ok(results.some(result => result.status === 'rejected'));
    assert.deepEqual(await readdir(cwd), [...before, 'release'].sort());
    const assets = success.value;
    assert.deepEqual(await readdir(path.join(cwd, 'release/public/js')), [assets.js['card']!.filename]);
    const manifest = await readFile(path.join(cwd, 'release/private/document-assets.json'), 'utf8');
    const script = assets.js['card']!;
    assert.equal(manifest, JSON.stringify({ version: 1, assets, files: { [script.url]: { file: `js/${script.filename}` } } }));
    await write('release/public/keep', 'untouched');
    await assert.rejects(prepareDocument(plan, dirs), /new output/);
    assert.equal(await readFile(path.join(cwd, 'release/public/keep'), 'utf8'), 'untouched');
    await write('worker.mts', `import register from './release/private/register.mjs';
        import { createRenderer, type Register } from '@nuckty/core/runtime';
        const checked: Register = register;
        await createRenderer(checked);`);
    execFileSync('tsc', ['--strict', '--noEmit', '--module', 'NodeNext', '--allowJs', 'false',
        '--typeRoots', path.resolve(import.meta.dirname, '../../../../node_modules/@types'), '--types', 'node', 'worker.mts'], { cwd, stdio: 'pipe' });
});

test('prepare independently without pages, then run with just the compiled runtime and registration', async t => {
    const cwd = await mkdtemp(path.join(tmpdir(), 'nuckty-document-'));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    const card = path.join(cwd, 'blocks/card');
    const privateDir = path.join(cwd, 'private');
    const publicDir = path.join(cwd, 'public');
    await mkdir(card, { recursive: true });
    await mkdir(path.join(cwd, 'config'));
    await writeFile(path.join(cwd, 'config/site.json'), '{"bundles":["card"]}');
    await writeFile(path.join(cwd, 'config/levels.json'), '["blocks"]');
    await writeFile(path.join(card, 'card.bemdecl.js'), "module.exports = ['card'];");
    await writeFile(path.join(card, 'card.css'), '.card {background:url(photo.png),url(mark.svg#paint)}');
    for (const image of ['photo.png', 'photo.avif', 'photo.webp', 'mark.svg']) {
        await writeFile(path.join(card, image), image);
    }
    await writeFile(path.join(card, 'card.js'), 'globalThis.ready = true;');
    await writeFile(path.join(card, 'card.nu.ts'), 'invalid template');
    const plan = await resolveDocumentPlan({ cwd });
    await assert.rejects(prepareAssets(plan, { publicDir, privateDir: path.join(publicDir, 'private') }), /separate/);
    await mkdir(path.join(cwd, 'external/media'), { recursive: true });
    await writeFile(path.join(cwd, 'external/media/a #1.pdf'), 'download');
    await writeFile(path.join(cwd, 'external/media/movie.mp4'), 'movie');
    await writeFile(path.join(cwd, 'config/robots.txt'), 'robots');
    const assets = await prepareAssets(plan, { publicDir, privateDir });
    const manifest: DocumentManifest = JSON.parse(await readFile(path.join(privateDir, 'document-assets.json'), 'utf8'));
    const { files } = manifest;
    assert.equal(manifest.version, 1);
    assert.equal(JSON.stringify(manifest.assets), JSON.stringify(assets));
    assert.equal(files['/a%20%231.pdf']?.file, 'a #1.pdf');
    assert.equal(files['/robots.txt']?.file, 'robots.txt');
    const movie = assets.videos['movie.mp4']!;
    assert.equal(files[`/${movie}`]?.file, movie);
    await assert.rejects(prepareAssets(plan, { publicDir, privateDir }), /empty resource/);

    for (const kind of ['css', 'js'] as const) {
        const { url, filename } = assets[kind]['card']!;
        assert.equal(files[url]?.file, `${kind}/${filename}`);
        assert.deepEqual(await readdir(path.join(publicDir, kind)), [filename]);
    }

    const raster = assets.images['card/photo.png']!;
    const svg = assets.images['card/mark.svg']!;
    assert.match(raster, /^_i[0-9a-f]{16}$/);
    const css = await readFile(path.join(publicDir, 'css', assets.css['card']!.filename), 'utf8');
    assert.ok(css.includes(`/${raster}`) && css.includes(`/${svg}#paint`));
    for (const kind of ['png', 'webp', 'avif']) {
        assert.equal(await readFile(path.join(publicDir, kind, `${raster.slice(2)}.${kind}`), 'utf8'), `photo.${kind}`);
    }
    assert.equal(await readFile(path.join(publicDir, 'svg', svg), 'utf8'), 'mark.svg');
    assert.equal(files[`/${svg}`]?.file, `svg/${svg}`);
    assert.deepEqual(files[`/${raster}`], {
        file: `png/${raster.slice(2)}.png`, avif: `avif/${raster.slice(2)}.avif`, webp: `webp/${raster.slice(2)}.webp`,
    });
    const listed = Object.values(files).flatMap(entry => Object.values(entry));
    const actual = (await readdir(publicDir, { recursive: true, withFileTypes: true }))
        .filter(entry => entry.isFile()).map(entry => path.relative(publicDir, path.join(entry.parentPath, entry.name)));
    assert.deepEqual(listed.sort(), actual.sort());
    const renderer = await createRenderer(() => {});
    const htmlUrls = renderer.renderDocument([
        { tag: 'link', attrs: { href: assets.css['card']!.url } },
        { tag: 'script', attrs: { src: assets.js['card']!.url } },
        { tag: 'img', attrs: { src: `/${raster}` } },
    ]);
    for (const name of [assets.css['card']!.filename, assets.js['card']!.filename, raster]) {
        assert.ok(htmlUrls.includes(`/${name}`));
    }

    await writeFile(path.join(card, 'card.nu.ts'), `import { block } from '@nuckty/core';
        export default function templates(): void {
            const saved = block('card');
            saved({ tag: 'article' });
            queueMicrotask(() => {
                try { saved({ tag: 'strong' }); } catch {}
            });
        }`);
    const register = await prepareTemplates(plan, privateDir);
    const worker = path.join(cwd, 'worker');
    const core = path.join(worker, 'node_modules/@nuckty/core');
    await mkdir(path.join(core, 'dist'), { recursive: true });

    for (const file of ['package.json', 'dist/runtime.js']) {
        await copyFile(path.resolve(import.meta.dirname, '../..', file), path.join(core, file));
    }

    await copyFile(register, path.join(worker, 'register.mjs'));
    const html = execFileSync(process.execPath, ['--no-experimental-strip-types', '--input-type=module', '-e', `
        import register from './register.mjs';
        import { createRenderer } from '@nuckty/core/runtime';
        const renderer = await createRenderer(register);
        process.stdout.write(renderer.renderDocument({ block: 'card' }));
    `], { cwd: worker, encoding: 'utf8' });
    assert.equal(html, '<!doctype html><article class=card></article>\n\n');
});

test('background reports isolate models and recover after errors without registering again', async () => {
    let calls = 0;
    const renderer = await createRenderer(() => {
        calls++;
        block<{ title: string }>('report').replace(node => {
            if (!node.props?.title) {
                throw new Error('Missing title');
            }

            return { block: 'article', elem: 'heading', elemMods: { level: '1' }, content: node.props.title };
        });
    });
    const report = (title: string) => renderer.renderDocument({ block: 'report', props: { title } });
    const first = report('A < B');
    assert.match(first, /^<!doctype html><h1 .*A &lt; B<\/h1>\n\n$/);
    assert.throws(() => report(''), /Missing title/);
    assert.equal(report('Second'), first.replace('A &lt; B', 'Second'));
    assert.equal(report('A < B'), first);
    assert.equal(calls, 1);
});

test('both portable profiles map flat bundles, raster originals and variants without projecting pages', async t => {
    const cwd = await mkdtemp(path.join(tmpdir(), 'nuckty-portable-assets-'));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    const write = (file: string, text: string) => writeFile(path.join(cwd, file), text);
    await mkdir(path.join(cwd, 'config'));
    await mkdir(path.join(cwd, 'blocks/card'), { recursive: true });
    await write('config/site.json', '{"bundles":["card"]}');
    await write('config/levels.json', '["blocks"]');
    await write('config/config-nuckty.ts', `import targets from './targets.js'; export default { targets };`);
    await write('config/targets.ts', `export default Object.fromEntries(['static', 'static-index'].map(type =>
        [type, { configDir: 'config', outDir: type, output: { type } }]));`);
    await write('blocks/card/card.bemdecl.js', `module.exports = ['card'];`);
    await write('blocks/card/card.css', '.card { background: url(./image.jpeg) }');
    await write('blocks/card/image.jpeg', 'original');
    await write('blocks/card/image.webp', 'variant');
    for (const target of ['static', 'static-index']) {
        const plan = await resolveDocumentPlan({ cwd, target });
        const assets = await prepareDocument(plan, { releaseDir: target });
        const { files }: DocumentManifest = JSON.parse(await readFile(path.join(cwd, target, 'private/document-assets.json'), 'utf8'));
        const image = assets.images['card/image.jpeg']!;
        const css = assets.css['card']!;
        assert.deepEqual(files[`/${image}`], { file: image, webp: image.replace('.jpeg', '.webp') });
        assert.equal(files[css.url]?.file, css.filename);
        assert.ok((await readFile(path.join(cwd, target, 'public', css.filename), 'utf8')).includes(image));
    }
});

test('one plan and document builder match static HTML, bundles and compressed bytes', async t => {
    const cwd = await mkdtemp(path.join(tmpdir(), 'nuckty-parity-'));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    await linkNuckty(cwd);
    for (const dir of ['config', 'blocks/report', 'content']) {
        await mkdir(path.join(cwd, dir), { recursive: true });
    }
    const write = (file: string, text: string) => writeFile(path.join(cwd, file), text);
    await write('config/config-nuckty.ts', `export default {
        targets: { main: { configDir: 'config', outDir: 'site' } }, ext: ['./document.mjs']
    };`);
    await write('config/site.json', '{"baseUrl":"https://example.org","bundles":["report"]}');
    await write('config/levels.json', '["content", "blocks"]');
    await write('config/sitemap.yml', 'sitemap:\n  - Report [/, index.md]\n');
    await write('content/index.md', '# Report\n');
    await write('document.mjs', `export function makeDocument(model, assets) {
        return [{ tag: 'link', attrs: { href: assets.css.report.url } }, { block: 'report', content: model.title }];
    }
    export function register(env) { env.document.register(({ assets }) => makeDocument({ title: 'A & B' }, assets)); }`);
    await write('blocks/report/report.bemdecl.js', "module.exports = ['report'];");
    await write('blocks/report/report.css', '.report { color: blue }');
    await write('blocks/report/my tag.ts', `import { createRequire as require } from 'node:module';
        const createNodeRequire = require(import.meta.url);
        export const tag = createNodeRequire('node:path').basename('/main');`);
    await write('blocks/report/role.ts', `export const role = 'wrong';`);
    await write('blocks/report/role.js', `exports.role = require('node:path').basename('/note');`);
    await write('blocks/report/report.nu.ts', `import { block } from '@nuckty/core';
        import { createRequire as createNodeRequire } from 'node:module';
        import { tag } from './my%20tag.js';
        import { role } from './role.js';
        const require = createNodeRequire(import.meta.url);
        export default async function templates() {
            await Promise.resolve();
            block('report')({ tag, attrs: { role: require('node:path').basename(role) } });
            queueMicrotask(() => {
                try { block('report')({ tag: 'strong' }); } catch {}
            });
        }`);
    const plan = await resolveDocumentPlan({ cwd, target: 'main' });
    const assets = await prepareDocument(plan, { releaseDir: 'build/v1' });
    const { default: register } = await import(path.join(cwd, 'build/v1/private/register.mjs'));
    const { makeDocument } = await import(path.join(cwd, 'document.mjs'));
    const renderer = await createRenderer(register);
    const html = renderer.renderDocument(makeDocument({ title: 'A & B' }, assets));
    assert.match(html, /<main class=report role=note>A &amp; B<\/main>/);
    execFileSync(process.execPath, ['--no-experimental-strip-types', 'node_modules/@nuckty/core/dist/bin/nuckty.js', 'build', 'main'], { cwd, stdio: 'pipe' });
    const css = `css/${assets.css['report']!.filename}`;
    const read = (file: string) => readFile(path.join(cwd, file));
    assert.deepEqual(await read(`build/v1/public/${css}`), await read(`site/${css}`));
    assert.deepEqual(Buffer.from(html), await read('site/html/index.html'));
    assert.deepEqual(await encode(Buffer.from(html), 'br'), await read('site/brotli/index.html.br'));
    assert.deepEqual(await encode(Buffer.from(html), 'gzip'), await read('site/gzip/index.html.gz'));
});
