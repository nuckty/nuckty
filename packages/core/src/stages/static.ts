import { promises as fs } from 'node:fs';
import path from 'node:path';
import { html as namespaces, parse, type DefaultTreeAdapterTypes } from 'parse5';
import { escapeAttribute } from 'entities/escape';
import type { StaticOutput } from '../targets/config.js';
import type { BuildContext } from '../pipeline/pipeline.js';
import { transformImagePathShared } from '../markdown/image-mapping.js';
import { generateFileHash, generateHash } from '../utils/hash.js';
import { hasInlineUrls } from './css.js';
import { assertArtifactPath } from './artifact-path.js';

export function staticFile(route: string): string {
    if (route === '/') {
        return 'index.html';
    }
    const segments = route.slice(1).split('/');

    if (!route.startsWith('/') || /[\\?#%:\x00-\x20<>"|*]/.test(route)
        || segments.some(segment => !segment || segment.endsWith('.') || segment.startsWith('.'))) {
        throw new Error(`Non-canonical static route: ${route}`);
    }

    return route === '/404' ? '404.html' : `${route.slice(1)}/index.html`;
}

interface StaticLayout {
    routes: Map<string, string>;
    files: Set<string>;
    directories: Set<string>;
    hashes: Map<string, string>;
}

export function staticLayout(ctx: Pick<BuildContext, 'store'>): StaticLayout {
    const store = ctx.store;
    const routes = new Map(Object.keys(store.sitemap?.pages ?? {}).map(url => [url, staticFile(url)]));
    const files = new Set([...Object.keys(store.downloads ?? {}), ...Object.values(store.videoHash ?? {}),
        ...Object.values(store.cssHash ?? {}).map(asset => asset.filename), ...Object.values(store.jsHash ?? {}).map(asset => asset.filename)]);

    if (!routes.has('/')) {
        throw new Error('Static output requires a home page at /');
    }
    for (const [name, image] of Object.entries(store.imageStats ?? {})) {
        files.add(name);
        for (const format of ['webp', 'avif'] as const) {
            if (image[format]) {
                files.add(`${image.hash}.${format}`);
            }
        }
    }
    if (store.configFiles) {
        for (const name of store.configFiles) {
            files.add(name);
        }
    }
    for (const name of files) {
        if (!name || /[\\/]/.test(name) || name.startsWith('.')) {
            throw new Error(`Invalid static resource name: ${name}`);
        }
    }
    const names = new Set<string>();
    const dirs = new Map<string, string>();
    for (const name of [...files, ...routes.values()]) {
        const key = name.normalize().toLowerCase();
        if (names.has(key)) {
            throw new Error(`Static output collision: ${name}`);
        }
        names.add(key);
        for (let dir = path.posix.dirname(name); dir !== '.'; dir = path.posix.dirname(dir)) {
            const normalized = dir.normalize().toLowerCase();
            if (dirs.has(normalized) && dirs.get(normalized) !== dir) {
                throw new Error(`Static directory collision: ${dir}`);
            }
            dirs.set(normalized, dir);
        }
    }
    for (const dir of dirs.keys()) {
        if (names.has(dir)) {
            throw new Error(`Static file/directory collision: ${dir}`);
        }
    }

    const hashes = new Map(store.staticImageHashes);
    for (const video of Object.values(store.videoHash ?? {})) {
        hashes.set(video, path.posix.parse(video).name);
    }
    for (const asset of [...Object.values(store.cssHash ?? {}), ...Object.values(store.jsHash ?? {})]) {
        hashes.set(asset.filename, asset.hash);
    }

    return { routes, files, directories: new Set(dirs.values()), hashes };
}

const HTML_BACKGROUND_ELEMENTS = new Set(['body', 'table', 'colgroup', 'col', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td']);
const SVG_URL_PROPERTIES = new Set(['fill', 'stroke', 'filter', 'clip-path', 'mask', 'cursor', 'marker', 'marker-start', 'marker-mid', 'marker-end']);

// Patch only parsed attribute spans. This covers raw fragments and template output
// together without serializing the DOM or touching scripts, comments or examples.
export function projectHtml(html: string, file: string, routes: Map<string, string>, files: Set<string>, images: Record<string, string>, type: StaticOutput['type'] = 'static', sourceFile?: string): string {
    const edits: Array<{ start: number; end: number; text: string }> = [];
    const relative = (value: string): string => {
        const url = value.trim().replace(/[\t\r\n]/g, '');
        if (!url || /^(?:[a-z][\w+.-]*:|\/\/|[?#])/i.test(url)) {
            return value;
        }
        if (file === '404.html') {
            throw new Error(`Static 404 must be standalone: ${url}`);
        }
        const prefix = url.split(/[?#]/, 1)[0]!;
        const decoded = decodeURIComponent(prefix);
        const key = path.posix.resolve('/', path.posix.dirname(file), decoded).slice(1);
        const rootKey = decoded.replace(/^\//, '');
        let dest = routes.get('/' + key) ?? (files.has(key) ? key : undefined);
        if (!dest && key.endsWith('.html') && [...routes.values()].includes(key)) {
            dest = key;
        }
        if (!dest) {
            const mapped = transformImagePathShared(prefix, { imageMapping: images, sourceFile });
            dest = mapped !== prefix ? mapped.slice(1) : files.has(rootKey) ? rootKey : undefined;
        }

        if (!dest || decoded.includes('\\') || /%2f/i.test(prefix)) {
            throw new Error(`Unknown static URL "${url}" in ${file}`);
        }

        const directory = type === 'static' && path.posix.basename(dest) === 'index.html';
        const relativePath = path.posix.relative(path.posix.dirname(file), directory ? path.posix.dirname(dest) : dest);
        const encoded = relativePath.split('/').map(encodeURIComponent).join('/');

        return (directory ? `${encoded || '.'}/` : encoded) + url.slice(prefix.length);
    };
    function visit(node: DefaultTreeAdapterTypes.Node): void {
        if ('tagName' in node) {
            if (node.tagName === 'base') {
                throw new Error('Static output cannot use <base>');
            }
            if (node.tagName === 'style' && node.childNodes.some(child => 'value' in child && hasInlineUrls(child.value))) {
                throw new Error('Move static inline URLs to a CSS bundle');
            }
            for (const attr of node.attrs) {
                const name = attr.prefix ? `${attr.prefix}:${attr.name}` : attr.name;
                const background = name === 'background' && node.namespaceURI === namespaces.NS.HTML && HTML_BACKGROUND_ELEMENTS.has(node.tagName);
                const loc = node.sourceCodeLocation?.attrs?.[name];

                // A second body tag can supply attributes without a source span on the merged element.
                if (file === '404.html' && background && !/^data:/i.test(attr.value.trim())) {
                    throw new Error(`Static 404 cannot load ${attr.value}`);
                }
                if (!loc) {
                    continue;
                }
                let value = attr.value;
                const svgResource = node.namespaceURI === namespaces.NS.SVG && node.tagName !== 'a'
                    && (name === 'href' || name === 'xlink:href');
                if (file === '404.html' && name === 'srcdoc' && node.tagName === 'iframe') {
                    visit(parse(value, { sourceCodeLocationInfo: true, scriptingEnabled: false }));
                }
                if (file === '404.html' && node.namespaceURI === namespaces.NS.SVG && SVG_URL_PROPERTIES.has(name)
                    && hasInlineUrls(`a{${name}:${value}}`)) {
                    throw new Error(`Static 404 cannot load ${value}`);
                }
                if (file === '404.html' && svgResource && !/^(?:#|data:)/i.test(value.trim())) {
                    throw new Error(`Static 404 cannot load ${value}`);
                }
                if (file === '404.html' && (['src', 'poster', 'srcset', 'imagesrcset'].includes(name)
                    || (name === 'href' && node.tagName === 'link') || (name === 'data' && node.tagName === 'object')) && !/^data:/i.test(value)) {
                    throw new Error(`Static 404 cannot load ${value}`);
                }
                if (name === 'srcset' || name === 'imagesrcset') {
                    value = value.replace(/(?:^|(?<=,))(\s*)([^,\s]\S*)/g, (_, space, token: string) => {
                        const url = token.replace(/,+$/, '');

                        if (file === '404.html' && !/^data:/i.test(url)) {
                            throw new Error(`Static 404 cannot load ${url}`);
                        }

                        return space + relative(url) + token.slice(url.length);
                    });
                } else if (background || ['src', 'href', 'xlink:href', 'poster', 'action', 'formaction', 'cite'].includes(name) || (name === 'data' && node.tagName === 'object')) {
                    value = relative(value);
                } else if (name === 'style' && hasInlineUrls(`a{${value}}`)) {
                    throw new Error('Move static inline URLs to a CSS bundle');
                }
                if (value !== attr.value) {
                    edits.push({ start: loc.startOffset, end: loc.endOffset, text: `${name}="${escapeAttribute(value)}"` });
                }
            }
            if ('content' in node) {
                visit(node.content);
            }
        }
        if ('childNodes' in node) {
            node.childNodes.forEach(visit);
        }
    }
    visit(parse(html, { sourceCodeLocationInfo: true, scriptingEnabled: false }));
    for (const edit of edits.sort((a, b) => b.start - a.start)) {
        html = html.slice(0, edit.start) + edit.text + html.slice(edit.end);
    }

    return html;
}

export function recordStaticPage(layout: StaticLayout, file: string, html: string): void {
    layout.hashes.set(file, generateHash(html));
}

export async function verifyStatic(ctx: BuildContext): Promise<void> {
    const layout = ctx.cache.get('staticLayout') as StaticLayout | undefined;
    if (!layout) {
        throw new Error('Static output requires a sitemap');
    }
    const { routes, files, directories, hashes } = layout;
    const expected = new Set([...files, ...routes.values()]);
    await assertArtifactPath(ctx.outDir);
    async function check(dir: string): Promise<void> {
        for (const entry of await fs.readdir(path.join(ctx.outDir, dir), { withFileTypes: true })) {
            const name = dir + entry.name;
            if (entry.isDirectory() && directories.has(name)) {
                await check(name + '/');
            } else if (!entry.isFile() || !expected.delete(name)) {
                throw new Error(`Unexpected static artifact: ${name}`);
            } else if (hashes.has(name) && hashes.get(name) !== await generateFileHash(path.join(ctx.outDir, name))) {
                throw new Error(`Static artifact hash mismatch: ${name}`);
            }
        }
    }
    await check('');
    if (expected.size) {
        throw new Error(`Missing static artifacts: ${[...expected].join(', ')}`);
    }
}
