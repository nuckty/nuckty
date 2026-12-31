/** Copy next to an installed core. Never import it before installing the hooks. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = realpathSync('node_modules/@nuckty/core');
const dist = join(root, 'dist') + sep;
const files = new Set();
const requests = new Set();
const sources = new Map();
const standalone = 'markdown/standalone.js';

// Match the actual distributed chunks, not a second diagnostic build.
for (const name of readdirSync(join(root, 'dist'), { recursive: true })) {
    assert.doesNotMatch(name, /metafile/);

    if (name.endsWith('.js.map')) {
        const map = join(root, 'dist', name);
        const inputs = JSON.parse(readFileSync(map, 'utf8')).sources;
        const bundled = inputs.filter(input => input.includes('/node_modules/'));
        const own = inputs.filter(input => !bundled.includes(input));
        assert.ok(own.every(input => /^(\.\.\/)+src\//.test(input)), `Unknown source in ${name}`);
        const code = own.map(input => input.split('src/')[1]);

        if (name === `${standalone}.map`) {
            const notices = readFileSync(join(dist, 'markdown/NOTICES.txt'), 'utf8');
            const packages = new Set(bundled.map(input => input.split('/node_modules/').at(-1).split('/')[0]));
            for (const pkg of ['unified', 'remark-gfm', 'remark-parse', 'remark-directive', 'vfile', 'unist-util-visit']) {
                assert.ok(packages.has(pkg), `Missing parser dependency: ${pkg}`);
            }
            for (const pkg of packages) {
                assert.ok(notices.includes(`${pkg}@`), `Missing notice: ${pkg}`);
            }
            assert.deepEqual(code, ['markdown/parser.ts']);
            code.push(standalone);
        } else {
            assert.deepEqual(bundled, [], `Bundled dependency in ${name}`);
        }
        sources.set(map.slice(0, -4), code);
    }
}
assert.equal([...sources.values()].filter(inputs => inputs.includes('bem/template-context.ts')).length, 1);
registerHooks({
    resolve(name, context, next) {
        requests.add(name.replace(/^node:/, ''));

        return next(name, context);
    },
    load(url, context, next) {
        if (url.startsWith('file:')) {
            files.add(fileURLToPath(url));
        }

        return next(url, context);
    },
});

function graph() {
    const packages = new Set();
    const code = new Set();
    const addons = [];

    for (const file of new Set([...files, ...Object.keys(require.cache)])) {
        if (file.endsWith('.node')) {
            addons.push(file);
        }
        if (file.startsWith(dist) && file.endsWith('.js')) {
            assert.ok(sources.has(file), `Unmapped chunk: ${file}`);
            for (const input of sources.get(file)) {
                code.add(input);
            }
        } else if (file !== join(root, 'package.json')) {
            const pkg = file.split(`${sep}node_modules${sep}`).at(-1);

            if (pkg !== file) {
                packages.add(pkg.split(sep).slice(0, pkg.startsWith('@') ? 2 : 1).join('/'));
            }
        }
    }

    return { packages, code, addons };
}

function light(compressed = false) {
    const { packages, code, addons } = graph();
    assert.deepEqual([...packages], []);
    assert.deepEqual(addons, []);
    assert.equal(requests.has('zlib'), compressed);
    assert.equal(code.has('document/compress.ts'), compressed);
    assert.ok(code.has('bem/template-context.ts'));
    assert.doesNotMatch([...code].join('\n'), /^(build\.|blocks\/|env\/(config|loader)|document\/prepare|bin\/loader|markdown\/(remark|parser|standalone|html-postprocess)|stages\/(?!artifact-path))/m);
}

const core = await import('@nuckty/core');
light();
assert.equal(globalThis[Symbol.for('nuckty.templates.context')], undefined);
assert.deepEqual(Object.keys(require('@nuckty/core/package.json').exports).sort(), ['.', './browser', './package.json']);
await assert.rejects(import('@nuckty/core/runtime'), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' });
const arity = {
    DocumentFacade: 0, NucktyEnv: 0, Pipeline: 0, Templates: 0, allTargets: 1, assertArtifactPath: 1,
    attributes: 2, b: 2, block: 1, createMarkdown: 0, defineNucktyConfig: 1, externalRepoName: 1,
    generateFileHash: 1, generateNginxConfig: 1, getBuildConfig: 1, isToolingDirectory: 1, loadConfig: 1,
    loadPlugins: 3, markdownTemplates: 0, parseExternalSources: 1, render: 2, resolveAlternates: 4,
    resolveTarget: 2, runBuild: 1, runWithTemplates: 2, transformImagePathShared: 2, validateCommandArgs: 2,
    createRenderer: 1, encode: 2, prepareAssets: 2, prepareDocument: 2, prepareTemplates: 2, resolveDocumentPlan: 1,
};
assert.deepEqual(Object.fromEntries(Object.entries(core).map(([key, fn]) => [key, fn.length])), arity);

async function worker(isolated) {
    const { default: register } = await import('./a/release/private/register.mjs');
    const [a, b, c] = await Promise.all([core.createRenderer(register), core.createRenderer(async () => {
        await Promise.resolve();
        core.block('report')({ tag: 'aside' });
    }), core.createRenderer(register)]);
    const tree = { block: 'report', content: 'A & B' };
    const html = a.renderDocument(tree);
    assert.match(html, /<main class=report>A &amp; B<\/main>/);
    assert.equal(c.renderDocument(tree), html);
    assert.match(b.renderDocument(tree), /<aside /);
    assert.throws(() => core.block('report'), /loading templates/);
    await assert.rejects(core.createRenderer(async () => { throw new Error('bad registration'); }), /bad registration/);
    light();
    const bytes = Buffer.from(html);
    assert.deepEqual(bytes, readFileSync('a/site/html/index.html'));
    assert.deepEqual(await core.encode(bytes, 'identity'), bytes);
    light();
    const [br, gz, again] = await Promise.all(['br', 'gzip', 'br'].map(encoding => core.encode(bytes, encoding)));
    assert.deepEqual(br, again);
    assert.deepEqual(br, readFileSync('a/site/brotli/index.html.br'));
    assert.deepEqual(gz, readFileSync('a/site/gzip/index.html.gz'));
    light(true);

    if (isolated) {
        const md = core.createMarkdown();
        assert.equal(md.render('# Isolated').headings[0].anchor, 'isolated');
        assert.throws(() => md.render('<img src="a">'), /entities/);
        await assert.rejects(core.resolveDocumentPlan({ cwd: process.cwd() }), /esbuild/);
        assert.equal(a.renderDocument(tree), html);
    }
}

async function markdown() {
    const a = core.createMarkdown();
    const b = core.createMarkdown({ slugify: { separator: '::' } });
    assert.equal(b.render('# Hello World').headings[0].anchor, 'hello::world');
    assert.equal(a.render('# Hello World').headings[0].anchor, 'hello-world');
    const { packages, code, addons } = graph();
    assert.ok(code.has(standalone) && code.has('markdown/parser.ts'));
    assert.deepEqual([...packages], []);
    assert.ok(code.has('markdown/remark.ts') && !code.has('build.ts') && !code.has('document/prepare.ts'));
    assert.ok(!code.has('markdown/html-postprocess.ts') && !packages.has('entities'));
    assert.deepEqual(core.createMarkdown({ imageMapping: { 'a&b.svg': 'ok.svg' } }).render('<img src="a&amp;b.svg">').tree,
        [{ raw: '<img src="/ok.svg">' }]);
    assert.deepEqual([...graph().packages], ['entities']);
    assert.ok(graph().code.has('markdown/html-postprocess.ts'));
    assert.ok(files.has(require.resolve('entities/decode')));
    assert.ok(!files.has(fileURLToPath(import.meta.resolve('entities/decode'))));
    assert.deepEqual(addons, []);
    assert.ok(!requests.has('zlib'));

    const { default: gfm } = await import('remark-gfm');
    const { default: directive } = await import('remark-directive');
    const source = '# Check\n\n- [x] ~~deleted~~\n\n:note[text]\n\n| a |\n| - |\n| b |';
    let calls = 0;
    function inspect() {
        return (tree, file) => {
            calls++;
            assert.deepEqual(tree.children.map(node => node.type), ['heading', 'list', 'paragraph', 'table']);
            assert.equal(tree.children[1].children[0].checked, true);
            assert.equal(tree.children[2].children[0].type, 'textDirective');
            assert.equal(file.message('test', tree.children[0]).line, 1);
            assert.equal(file.messages.length, 1);
        };
    }
    const extra = core.createMarkdown({ remarkPlugins: [gfm, directive, inspect, inspect, gfm] });
    assert.deepEqual(extra.render(source), a.render(source));
    assert.deepEqual(extra.render(source), a.render(source));
    assert.equal(calls, 2);
    assert.throws(() => core.createMarkdown({ remarkPlugins: [() => async () => {}] }).render(source), /runSync/);
}

function project(dir, tag, output) {
    const cwd = resolve(dir);
    const write = (file, text) => writeFileSync(join(cwd, file), text);

    for (const folder of ['config', 'content', 'blocks/report']) {
        mkdirSync(join(cwd, folder), { recursive: true });
    }
    write('package.json', '{"private":true}');
    const main = { configDir: 'config', outDir: 'site', output };
    write('config/config-nuckty.ts', `export default { targets: { main: ${JSON.stringify(main)} }, ext: ['./document.mjs'] };`);
    write('config/site.json', '{"baseUrl":"https://example.org","bundles":["report"]}');
    write('config/levels.json', '["content","blocks"]');
    write('config/sitemap.yml', 'sitemap:\n  - Report [/, index.md]\n');
    write('content/index.md', '# Report\n');
    write('document.mjs', `export function register(env) { env.document.register(() => ({ block: 'report', content: 'A & B' })); }`);
    write('blocks/report/report.bemdecl.js', `module.exports = ['report'];`);
    write('blocks/report/report.css', '.report { color: red }');
    write('blocks/report/report.js', 'globalThis.ready = true;');
    write('blocks/report/report.nu.ts', `import { block } from '@nuckty/core';
        export default async function templates() { await Promise.resolve(); block('report')({ tag: '${tag}' }); }`);

    return cwd;
}

async function concurrent(phase) {
    const portable = phase === 'portable';
    const cwd = project(phase, 'main', portable ? { type: 'static' } : undefined);

    // Supply a page without parsing Markdown, so HTML projection loads entities first.
    if (portable || phase === 'empty') {
        writeFileSync(join(cwd, 'config/site.json'), '{"bundles":[]}');
        writeFileSync(join(cwd, 'config/sitemap.yml'), 'sitemap: []\n');
        writeFileSync(join(cwd, 'document.mjs'), `export function register(env) {
            env.pipeline.after('sitemap', ctx => { ctx.store.sitemap.pages['/'] = { url: '/' }; });
            env.document.register(() => ({ tag: 'main', content: 'Report' }));
        }`);
    }
    const plan = await core.resolveDocumentPlan({ cwd });
    const check = () => {
        const result = core.createMarkdown({ imageMapping: { 'a&b.svg': 'ok.svg' } }).render('# Check\n\n<img src="a&amp;b.svg">');
        assert.equal(result.headings[0].anchor, 'check');
        assert.deepEqual(result.tree.at(-1), { raw: '<img src="/ok.svg">' });
        assert.match(core.generateNginxConfig(cwd), /server/);
    };
    // parse5 has its own dependency. Probe the core's entities entry during HTML projection.
    const escape = portable ? import.meta.resolve('entities/escape') : undefined;
    const asynchronous = [];
    let syncEntry = false;
    let scheduled = false;
    let checked = false;
    const hooks = registerHooks({
        load(url, context, next) {
            const result = next(url, context);
            const inputs = url.startsWith('file:') ? sources.get(fileURLToPath(url)) : undefined;
            const trigger = portable ? url === escape
                : inputs?.includes(phase === 'assets' ? 'utils/downloads.ts' : 'stages/nginx.ts');

            // A required entry links its ESM imports in the same turn, even on Node versions
            // that tolerate mixed loading. Exercise the first possible call from another task.
            if (inputs && context.conditions.includes('require')) {
                syncEntry = true;
                queueMicrotask(() => { syncEntry = false; });
            }
            if (!syncEntry && inputs?.some(input =>
                ['utils/downloads.ts', 'markdown/slugify.ts', 'stages/nginx.ts'].includes(input))) {
                asynchronous.push(url);
            }
            if (phase !== 'empty' && !scheduled && trigger) {
                scheduled = true;
                queueMicrotask(() => {
                    const { code } = graph();
                    check();
                    assert.ok(!code.has('markdown/remark.ts'));
                    assert.equal(code.has('stages/nginx.ts'), phase === 'build');
                    checked = true;
                });
            }

            return result;
        },
    });

    if (phase === 'assets') {
        await core.prepareAssets(plan, { publicDir: 'public', privateDir: 'private' });
        assert.ok(graph().packages.has('lightningcss'));
    } else {
        await core.runBuild({ command: 'build', cwd });
        assert.match(readFileSync(join(cwd, portable ? 'site/index.html' : 'site/html/index.html'), 'utf8'), /<main/);
    }
    hooks.deregister();
    assert.deepEqual(asynchronous, [], 'Shared dependencies must link synchronously');
    const { packages, code } = graph();
    assert.equal(packages.has('parse5'), portable);
    if (phase === 'empty') {
        assert.deepEqual([...packages], ['esbuild']);
        assert.ok(!code.has('markdown/remark.ts'));
    } else {
        assert.ok(checked, `Missing first-use check during ${phase}`);
    }
    check();
}

async function prepare() {
    const dirs = [project('a', 'main'), project('b', 'section')];
    const plans = await Promise.all(dirs.map(cwd => core.resolveDocumentPlan({ cwd })));
    const plan = graph();
    assert.deepEqual([...plan.packages], ['esbuild']);
    assert.ok(!plan.code.has('document/prepare.ts') && !plan.code.has('markdown/parser.ts'));
    assert.deepEqual(plan.addons, []);
    await core.prepareTemplates(plans[0], 'templates');
    const templates = graph();
    assert.deepEqual([...templates.packages], ['esbuild']);
    assert.deepEqual(templates.addons, []);
    assert.doesNotMatch([...templates.code].join('\n'), /^stages\/(?!artifact-path)/m);
    await Promise.all(plans.map(plan => core.prepareDocument(plan, { releaseDir: 'release' })));
    await assert.rejects(core.prepareDocument(plans[0], { releaseDir: 'release' }), /new output/);
    const assets = graph();
    assert.ok(assets.packages.has('lightningcss') && !assets.packages.has('parse5') && !assets.packages.has('remark-parse'));
    assert.ok(!assets.code.has('markdown/parser.ts'));
    assert.ok(assets.code.has('stages/css.ts') && !assets.code.has('stages/sitemap.ts'));
    await Promise.all(dirs.map(cwd => core.runBuild({ command: 'build', cwd })));
    const build = graph();
    assert.ok(build.code.has('markdown/parser.ts') && !build.code.has(standalone));
    assert.ok(!build.packages.has('parse5') && build.packages.has('remark-parse') && build.packages.has('unified'));
    assert.match(readFileSync('b/site/html/index.html', 'utf8'), /<section /);
    const html = readFileSync('a/site/html/index.html');
    execFileSync(process.execPath, ['--no-experimental-strip-types', join(root, 'dist/bin/nuckty.js'), 'build', 'main'], { cwd: dirs[0] });
    assert.deepEqual(html, readFileSync('a/site/html/index.html'));
    writeFileSync('worker.mts', `import register from './a/release/private/register.mjs';
        import { createRenderer, createMarkdown, encode, type Register, type MarkdownResult, type Encoding } from '@nuckty/core';
        const checked: Register = register;
        const result: MarkdownResult = createMarkdown().render('# A');
        const html: string = (await createRenderer(checked)).renderDocument(result.tree);
        const encoding: Encoding = 'gzip';
        const bytes: Promise<Buffer> = encode(Buffer.from(html), encoding);`);
}

async function extension(dependency) {
    const portable = ['parse5', 'entities/escape'].includes(dependency);
    const raw = dependency === 'entities/decode';
    const dirs = ['first', 'second'].map(dir => project(dir, 'main', portable ? { type: 'static' } : undefined));
    const url = import.meta.resolve(dependency);
    const img = '<img src="a&amp;b.svg">';
    const options = { imageMapping: { 'a&b.svg': 'ok.svg' } };
    const md = raw && core.createMarkdown(options);
    const check = () => {
        const result = (md || core.createMarkdown(options)).render(`# Check\n\n${img}`);
        assert.equal(result.headings[0].anchor, 'check');
        assert.deepEqual(result.tree.at(-1), { raw: '<img src="/ok.svg">' });
    };

    for (const cwd of dirs) {
        writeFileSync(join(cwd, 'content/index.md'), `# Report\n\n~~deleted~~\n\n${portable ? '' : img}`);
        writeFileSync(join(cwd, 'document.mjs'), `
            ${portable ? '' : `import '${dependency}';`}
            import assert from 'node:assert/strict';
            const { visit } = await import('unist-util-visit');
            const { VFile } = await import('vfile');
            const { default: parse } = await import('remark-parse');
            const { default: gfm } = await import('remark-gfm');
            const { default: directive } = await import('remark-directive');
            export async function register(env) {
                await Promise.resolve();
                function transform() {
                    assert.deepEqual(this.attachers.map(([fn]) => fn), [parse, gfm, directive, transform]);
                    return (tree, file) => {
                        assert.ok(file instanceof VFile);
                        assert.equal(tree.children[1].children[0].type, 'delete');
                        visit(tree, 'text', node => { node.value += ' visited'; });
                    };
                }
                for (const plugin of [transform, transform, parse, gfm, directive]) {
                    env.markdown.use(plugin);
                }
                ${portable ? `let pending;
                env.pipeline.before('html', () => { pending = import('${dependency}'); });
                env.pipeline.after('html', async () => { await pending; });` : ''}
                env.document.register(({ page }) => ({ tag: 'main', content: page.headings[0].text }));
            }`);
    }

    // Trigger the caller from the first load itself, not a guessed number of microtasks.
    let during;
    const hook = registerHooks({
        load(current, context, next) {
            const result = next(current, context);

            if (current === url && !during) {
                assert.ok(context.conditions.includes('import'));
                during = Promise.resolve().then(() => {
                    const { code } = graph();
                    assert.equal(code.has('markdown/remark.ts'), raw || portable);
                    assert.ok(!code.has('markdown/html-postprocess.ts'));
                    check();
                }).catch(error => error);
            }

            return result;
        },
    });
    const build = cwd => core.runBuild({ cwd, command: 'build' });
    const results = await Promise.allSettled(dirs.map(build));
    hook.deregister();
    assert.ok(during, `No extension import of ${dependency}`);
    const errors = [await during, ...results.filter(result => result.status === 'rejected').map(result => result.reason)];
    try {
        check();
    } catch (error) {
        errors.push(error);
    }
    if (errors.some(Boolean)) {
        throw new AggregateError(errors.filter(Boolean), `Concurrent import of ${dependency}`);
    }
    await build(dirs[0]);
    for (const cwd of dirs) {
        assert.match(readFileSync(join(cwd, portable ? 'site/index.html' : 'site/html/index.html'), 'utf8'), /<main>Report visited<\/main>/);
    }
    check();
}

const phase = process.argv[2];

if (['build', 'portable', 'assets', 'empty'].includes(phase)) {
    await concurrent(phase);
} else if (phase === 'prepare') {
    await prepare();
} else if (phase === 'markdown') {
    await markdown();
} else if (phase === 'worker' || phase === 'isolated') {
    await worker(phase === 'isolated');
} else {
    await extension(phase);
}
