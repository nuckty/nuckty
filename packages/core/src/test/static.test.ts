import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveTarget, resolveAlternates, type NucktyConfig } from '../targets/config.js';
import { projectHtml, staticFile, staticLayout } from '../stages/static.js';

const target = { name: 'en', lang: 'en', group: 'site', configDir: 'config', outDir: 'dist' };

test('static output validates plain exports and uses sibling publication paths', () => {
    for (const output of [null, {}, { type: 'other' }, { type: 'static', compression: true },
        ...['//', '/../', '/%2e/', '/a%2fb/', 'x/', '/x', '/x?/', '/x\\/', '/a//b/'].map(basePath => ({ type: 'static', basePath }))]) {
        assert.throws(() => resolveTarget({ targets: { en: { ...target, output } } } as NucktyConfig, 'en'), /output/);
    }
    const sibling = resolveTarget({ targets: { ru: { ...target, lang: 'ru', host: 'example.org', output: { type: 'static', basePath: '/ru/' } } } }, 'ru');
    assert.equal(resolveAlternates(target, [sibling], '/a').get('ru')?.url, 'https://example.org/ru/a/');
});

test('static files and raw attributes are relative to the open document', () => {
    const routes = new Map(['/', '/a/b', '/404'].map(url => [url, staticFile(url)]));
    const files = new Set(['0123456789abcdef.png']);
    const html = projectHtml('<a href="/?q#x">home</a><img srcset="data:image/png;base64,AA 1x, /x.png 2x"><script>"/x.png"</script>', 'a/b/index.html', routes, files, { 'x.png': '0123456789abcdef.png' }, 'static-index');
    assert.match(html, /\.\.\/\.\.\/index.html\?q#x/);
    const sources = projectHtml('<img srcset="/x.png, /x.png 2x">', 'index.html', routes, files, { 'x.png': '0123456789abcdef.png' });
    assert.match(sources, /0123456789abcdef.png, 0123456789abcdef.png 2x/);
    assert.match(html, /AA 1x, ..\/..\/0123456789abcdef.png 2x/);
    assert.match(html, /<script>"\/x.png"/);
    assert.throws(() => projectHtml('<a href="/">home</a>', '404.html', routes, files, {}), /404/);
    assert.throws(() => projectHtml('<base href="/">', 'index.html', routes, files, {}), /base/);
    assert.equal(staticFile('/a/b/c/d/e/f'), 'a/b/c/d/e/f/index.html');
});

test('reject non-portable paths, unowned resources and error dependencies', () => {
    for (const route of ['/a/..', '/x/', 'relative', '/x%2fy', '/a//b']) {
        assert.throws(() => staticFile(route), /route/);
    }
    for (const html of ['<a href="/unknown">', '<style>a{background:url(foo)}</style>', '<img style="background:url(x)">', '<script src="https://example.org/x.js"></script>']) {
        assert.throws(() => projectHtml(html, html.includes('script') ? '404.html' : 'index.html', new Map(), new Set(), {}), /static/i);
    }
    const layout = (...urls: string[]) => staticLayout({ store: { sitemap: {
        sitemap: [], md2url: {}, md2urls: {}, url2md: {},
        pages: Object.fromEntries(urls.map(url => [url, { url, title: '', name: '', file: '', breadcrumbs: [], section: null }])),
    } } });
    assert.throws(() => layout('/a'), /home page/);
    assert.throws(() => layout('/', '/index.html/foo'), /collision/);
    assert.throws(() => layout('/', '/a', '/A'), /collision/);
    assert.throws(() => layout('/', '/a/b', '/A/c'), /collision/);
    assert.throws(() => layout('/', '/404', '/404.html'), /collision/);
});

test('one page map emits directory links or explicit files, never changes resources or metadata', () => {
    const routes = new Map(['/', '/docs', '/docs/install', '/docs/usage', '/about', '/404'].map(url => [url, staticFile(url)]));
    const links = ['/', '/docs', '/docs/install', '/docs/usage?q#top', '/about/', '/404', '#x', '?q', 'https://example.org/docs/', '/a.png'];
    for (const type of ['static', 'static-index'] as const) {
        const index = type === 'static' ? '' : 'index.html';
        const project = (file: string, url: string) => projectHtml(`<a href="${url}">link</a>`, file, routes, new Set(['a.png']), {}, type).split('"')[1];
        assert.equal(project('index.html', '/docs/install'), `docs/install/${index}`);
        assert.deepEqual(links.map(url => project('docs/install/index.html', url)), [
            `../../${index}`, `../${index}`, index || './', `../usage/${index}?q#top`, `../../about/${index}`,
            '../../404.html', '#x', '?q', 'https://example.org/docs/', '../../a.png',
        ]);
    }
});

test('noscript projects real references while code and CSS strings stay literal', () => {
    const routes = new Map(['/docs/install', '/docs/usage'].map(url => [url, staticFile(url)]));
    const literal = `<pre>&lt;img src="example.svg"&gt;</pre><code>&lt;a href="/unknown"&gt;sample&lt;/a&gt;</code><script>"/docs/usage"</script><div style='--sample:"url(example.png)"'></div><style>a{content:"@import url(x)"}</style>`;
    for (const type of ['static', 'static-index'] as const) {
        const project = (html: string) => projectHtml(html, 'docs/install/index.html', routes, new Set(['x.svg']), {}, type);
        const suffix = type === 'static' ? '' : 'index.html';
        assert.equal(project('<noscript><a href="/docs/usage">Usage</a><img src="/x.svg"></noscript>'),
            `<noscript><a href="../usage/${suffix}">Usage</a><img src="../../x.svg"></noscript>`);
        assert.equal(project(literal), literal);
        assert.throws(() => project('<noscript><img src="example.svg"></noscript>'), /Unknown static URL/);
        assert.throws(() => project(`<div style='--sample:"url(x)";background:url(x)'></div>`), /inline URLs/);
        assert.throws(() => project('<style>@import "x.css";</style>'), /inline URLs/);
    }
    assert.throws(() => projectHtml('<img srcset="data:image/png;base64,AA 1x, https://example.org/x.png 2x">', '404.html', routes, new Set(), {}), /404/);
});

for (const type of ['static', 'static-index'] as const) {
    const project = (html: string, file = 'index.html') => projectHtml(html, file, new Map(), new Set(), {}, type);

    test(`${type} standalone 404 distinguishes SVG dependencies from links and embedded images`, () => {
        for (const attr of ['href', 'xlink:href']) {
            const safe = `<svg><use ${attr}="#icon"/><image ${attr}="data:image/png;base64,AA"/><a ${attr}="https://example.org/">Go</a></svg>`;
            assert.equal(project(safe, '404.html'), safe);
            for (const tag of ['image', 'use', 'feImage', 'script']) {
                const svg = `<svg><${tag} ${attr}="https://example.test/image.png"/></svg>`;
                assert.throws(() => project(svg, '404.html'), /404 cannot load/);
                assert.equal(project(svg), svg);
            }
        }
    });

    test(`${type} standalone 404 checks SVG paints, nested documents and live example markup`, () => {
        for (const html of [
            '<svg><rect fill="url(/gradient.svg#paint)"/></svg>',
            '<svg><path stroke="url(https://example.org/paint)"/></svg>',
            '<iframe srcdoc="&lt;img src=&quot;/x.png&quot;&gt;"></iframe>',
            '<pre><img src="/x.png"></pre>', '<code><img src="https://example.org/x.png"></code>',
        ]) {
            assert.throws(() => project(html, '404.html'), /404/, html);
        }
        const safe = '<pre>&lt;img src="/x.png"&gt;</pre><svg><rect fill="url(#paint)"/></svg><iframe srcdoc="&lt;p&gt;Text&lt;/p&gt;"></iframe>';
        assert.equal(project(safe, '404.html'), safe);
    });

    test(`${type} standalone 404 checks live HTML backgrounds, not escaped markup or inert attributes`, () => {
        const table = '<table background="/tile.png"><tr><td>404</td></tr></table>';
        const rows = '<table><colgroup><col></colgroup><thead><tr><th>Title</th></tr></thead><tbody><tr><td>404</td></tr></tbody><tfoot></tfoot></table>';

        assert.throws(() => project(table, '404.html'), /404 cannot load/);
        for (const tag of ['colgroup', 'col', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td']) {
            const html = rows.replace(`<${tag}>`, `<${tag} BACKGROUND="https://example.org/tile.png">`);
            assert.throws(() => project(html, '404.html'), /404 cannot load/, tag);
        }
        assert.throws(() => project('<body><body background="tile.png">', '404.html'), /404 cannot load/);
        const safe = '<pre>&lt;table background="/tile.png"&gt;</pre><div background="/tile.png"></div><table background="data:image/png;base64,AA"></table>';
        assert.equal(project(safe, '404.html'), safe);
        assert.equal(projectHtml(table, 'a/index.html', new Map(), new Set(['tile.png']), {}, type), table.replace('/tile.png', '../tile.png'));
    });

    test(`${type} inline image sets reject only actual URL candidates`, () => {
        const gradients = 'image-set(linear-gradient(red,blue) 1x,linear-gradient(green,red) 2x)';
        const safe = `<div style="background-image:${gradients}"></div><style>a{background:${gradients};content:'image-set("x.png" 1x)'}</style>`;
        assert.equal(project(safe), safe);
        for (const candidate of ['url(x.png)', '"x.png"', 'var(--image,"x.png")']) {
            const value = `image-set(linear-gradient(red,blue) 1x,${candidate} 2x)`;
            assert.throws(() => project(`<div style='background-image:${value}'></div>`), /inline URLs/);
            assert.throws(() => project(`<style>a{--bg:-webkit-${value}}</style>`), /inline URLs/);
        }
    });
}
