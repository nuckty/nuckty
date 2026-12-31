import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { createRequire } from 'node:module';
import type { Image, Url, Visitor } from 'lightningcss';
import { assertArtifactPath, resolveBuildFile } from './artifact-path.js';
import type { Stage, BuildContext } from '../pipeline/pipeline.js';
import { blockFiles, bundleInputs, writeBundle } from './bundle.js';
import type { BundleHashEntry } from './types.js';

// A registered CSS stage need not have any stylesheets to compile.
const require = createRequire(import.meta.url);
const lightning = (): typeof import('lightningcss') => require('lightningcss');

interface CssUrlToken {
    value: string;
    start: number;
    end: number;
}

function visitImageUrls(image: Image, visit: (url: Url) => void): void {
    if (image.type === 'url') {
        visit(image.value);
    } else if (image.type === 'image-set') {
        for (const option of image.value.options) {
            visitImageUrls(option.image, visit);
        }
    }
}

/** Parse real URL values, then edit their source spans to retain unrelated CSS. */
function cssUrlTokens(css: string): CssUrlToken[] {
    const lineStarts = [0];
    for (const match of css.matchAll(/\r\n|[\n\r\f]/g)) {
        lineStarts.push(match.index + match[0].length);
    }
    const tokens = new Map<number, CssUrlToken>();
    const collect = (url: Url): void => {
        const start = lineStarts[url.loc.line - 1]! + url.loc.column - 1;
        const stringToken = css[start] === '"' || css[start] === "'";
        let quote = stringToken ? css[start] : undefined;
        const first = stringToken ? start + 1 : css.indexOf('(', start) + 1;

        for (let index = first; index < css.length; index += 1) {
            const character = css[index];
            if (character === '\\') {
                index += 1;
            } else if (quote) {
                if (character === quote) {
                    if (stringToken) {
                        tokens.set(start, { value: url.url, start, end: index + 1 });

                        return;
                    }
                    quote = undefined;
                }
            } else if (character === '"' || character === "'") {
                quote = character;
            } else if (character === ')') {
                tokens.set(start, { value: url.url, start, end: index + 1 });

                return;
            }
        }
    };
    lightning().transform({ filename: 'image-references.css', code: Buffer.from(css), visitor: { Url: collect, Image: image => visitImageUrls(image, collect) } });

    return [...tokens.values()].sort((left, right) => right.start - left.start);
}

function rewriteCssUrls(css: string, tokens: CssUrlToken[], replacement: (value: string) => string | undefined): string {
    let result = css;
    for (const token of tokens) {
        const value = replacement(token.value);
        if (value !== undefined) {
            result = result.slice(0, token.start) + value + result.slice(token.end);
        }
    }

    return result;
}

/** Escape a value for a double-quoted CSS string. */
function cssString(value: string): string {
    return value.replace(/["\\\n\r\f]/g, character => character === '"' || character === '\\'
        ? `\\${character}`
        : `\\${character.charCodeAt(0).toString(16)} `);
}

function cssUrl(value: string): string {
    if (!/[\s"'()\\]/.test(value)) {
        return `url(${value})`;
    }

    return `url("${cssString(value)}")`;
}

function normalizeUrl(authored: string): string {
    return authored.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '').replace(/[\t\n\r]/g, '');
}

// Visit individual strings: returning a whole unparsed function can break var() deserialization.
// A var() fallback inherits its surrounding function, but type() and gradients have their own strings.
function imageSetStrings(visit: (value: string) => string | void): Visitor<never> {
    const functions: string[] = [];

    return {
        Function(fn) { functions.push(fn.name); },
        FunctionExit() { functions.pop(); },
        Token: {
            string(token) {
                if (!/^(?:-webkit-)?image-set$/i.test(functions.at(-1) ?? '')) {
                    return undefined;
                }
                const value = visit(token.value);

                return value === undefined ? undefined : { type: 'token', value: { type: 'string', value } };
            },
        },
    };
}

function rewriteStaticCss(css: string, replace: (value: string) => string): string {
    const result = lightning().transform({ filename: 'static.css', code: Buffer.from(css), visitor: {
        Url: url => ({ ...url, url: replace(url.url) }),
        Image(image) {
            if (image.type === 'image-set') {
                visitImageUrls(image, url => { url.url = replace(url.url); });

                return image;
            }

            return undefined;
        },
        ...imageSetStrings(replace),
    } });

    return result.code.toString();
}

export function hasInlineUrls(css: string): boolean {
    let found = false;
    const mark = (): void => { found = true; };
    const check = ({ url }: Url): void => {
        if (!/^(?:#|data:)/i.test(normalizeUrl(url))) {
            mark();
        }
    };
    lightning().transform({ filename: 'inline.css', code: Buffer.from(css), visitor: {
        Url: check,
        Rule: { import: mark },
        Image: image => visitImageUrls(image, check),
        ...imageSetStrings(mark),
    } });

    return found;
}

export async function processImageReferences(css: string, imageMapping: Record<string, string>): Promise<string> {
    return rewriteCssUrls(css, cssUrlTokens(css), authored => {
        const original = normalizeUrl(authored);
        if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(original)) {
            return undefined;
        }
        const suffixIndex = original.search(/[?#]/);
        const suffix = suffixIndex < 0 ? '' : original.slice(suffixIndex);
        let imagePath = suffixIndex < 0 ? original : original.slice(0, suffixIndex);
        try {
            imagePath = decodeURIComponent(imagePath);
        } catch {
            return undefined;
        }
        if (!/\.(?:png|jpg|jpeg|gif|svg|webp)$/i.test(imagePath)) {
            return undefined;
        }
        const normalized = path.posix.normalize(imagePath).replace(/^(?:\.\.\/)+/, '').replace(/^\//, '');
        let hashedFilename = Object.hasOwn(imageMapping, normalized) ? imageMapping[normalized] : undefined;
        if (hashedFilename === undefined && !normalized.includes('/')) {
            const matches = Object.entries(imageMapping).filter(([relativePath]) => path.posix.basename(relativePath) === normalized);
            if (matches.length > 1) {
                throw new Error(`Ambiguous image reference "${imagePath}": ${matches.map(([key]) => key).join(', ')}`);
            }
            hashedFilename = matches[0]?.[1];
        }
        if (hashedFilename === undefined) {
            return undefined;
        }
        // The images stage maps raster images to negotiated `_i<hash>` URLs and SVGs to `<hash>.svg`.
        return cssUrl(`/${hashedFilename}${suffix}`);
    });
}

export async function inlineHashedSVGs(css: string, siteDir: string): Promise<string> {
    const tokens = cssUrlTokens(css);
    const uniqueSvgFiles = new Set(tokens.map(token => token.value).filter(value => /^\/[a-f0-9]{16}\.svg$/.test(value)).map(value => value.slice(1)));
    const processed = new Map<string, string>();
    for (const hashedFilename of uniqueSvgFiles) {
        try {
            const svgPath = path.join(siteDir, 'svg', hashedFilename);
            const svgContent = await fs.readFile(svgPath, 'utf8');
            const dataUri = `data:image/svg+xml,${encodeURIComponent(svgContent).replace(/'/g, '%27')}`;
            processed.set(hashedFilename, dataUri);
        } catch (error) {
            // A reference to an SVG the build did not produce stays a URL; other read errors fail the build.
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
                throw error;
            }
        }
    }
    return rewriteCssUrls(css, tokens, value => {
        const dataUri = processed.get(value.slice(1));

        return dataUri === undefined ? undefined : `url('${dataUri}')`;
    });
}

/** Lightning CSS packs browser versions as major << 16 | minor << 8 | patch. */
const BROWSER_TARGETS = {
    android: 110 << 16,
    chrome: 110 << 16,
    edge: 110 << 16,
    firefox: 79 << 16,
    ios_saf: 16 << 16,
    safari: 16 << 16,
    samsung: 20 << 16,
    opera: 100 << 16,
};

/** Build one CSS bundle from the declared blocks' files, or return null when there are none. */
async function buildBundle(ctx: BuildContext, bundle: string, files: string[], imageMapping: Record<string, string>): Promise<BundleHashEntry | null> {
    if (files.length === 0) {
        return null;
    }
    const imports = files.map((file) => `@import "${cssString(file)}";\n`).join('');
    const entry = await resolveBuildFile(ctx.buildDir, `${bundle}.css`);
    await fs.writeFile(entry, imports);

    // Inline imports, add vendor prefixes for the targets and minify in one pass.
    const options = { filename: entry, minify: true, sourceMap: false, targets: BROWSER_TARGETS, errorRecovery: false };

    if (ctx.store.currentTarget?.output) {
        const levels = bundleInputs(ctx).levels.map(level => path.resolve(ctx.cwd, level));
        const bundled = await lightning().bundleAsync({ ...options, resolver: {
            async read(file) {
                const source = await fs.readFile(file, 'utf8');
                const directory = path.dirname(path.resolve(file));

                return rewriteStaticCss(source, authored => {
                    const value = normalizeUrl(authored);
                    if (/^(?:[a-z][\w+.-]*:|\/\/|#)/i.test(value)) {
                        return authored;
                    }
                    const url = value.split(/[?#]/, 1)[0]!;
                    const name = decodeURIComponent(url);
                    const destination = path.resolve(directory, name);
                    const level = !name.startsWith('/') && levels.find(dir => destination.startsWith(dir + path.sep));
                    const key = level
                        ? path.relative(level, destination).split(path.sep).join('/')
                        : name.replace(/^\//, '');
                    const fallback = path.posix.normalize(name).replace(/^\//, '');
                    const matches = !Object.hasOwn(imageMapping, key) && !fallback.includes('/')
                        ? Object.keys(imageMapping).filter(k => path.posix.basename(k) === fallback) : [];
                    const image = Object.hasOwn(imageMapping, key) ? imageMapping[key]
                        : Object.hasOwn(imageMapping, fallback) ? imageMapping[fallback]
                        : matches.length === 1 ? imageMapping[matches[0]!] : undefined;

                    if (!image) {
                        throw new Error(`Unresolved static CSS URL "${value}" in ${file}`);
                    }

                    return image + value.slice(url.length);
                });
            },
        } });

        return writeBundle(ctx.outDir, ctx.cwd, 'css', new TextDecoder().decode(bundled.code), files, true);
    }
    const bundled = lightning().bundle(options);
    let css = new TextDecoder('utf8').decode(bundled.code);

    css = await processImageReferences(css, imageMapping);
    css = await inlineHashedSVGs(css, ctx.outDir);

    return writeBundle(ctx.outDir, ctx.cwd, 'css', css, files);
}

/** CSS stage. Builds every configured bundle and stores the per-bundle hash map in `ctx.store.cssHash`. */
export const cssStage: Stage<BuildContext> = async (ctx: BuildContext): Promise<void> => {
    await fs.mkdir(ctx.buildDir, { recursive: true });
    await assertArtifactPath(ctx.outDir);
    await fs.mkdir(ctx.outDir, { recursive: true });

    const { bundles, levels, entities } = bundleInputs(ctx);
    const imageMapping = ctx.store.imageMapping ?? {};
    const cssHash: Record<string, BundleHashEntry> = Object.create(null);

    for (const bundle of bundles) {
        const entry = await buildBundle(ctx, bundle, await blockFiles(ctx.cwd, levels, entities(bundle), 'css'), imageMapping);

        if (entry) {
            cssHash[bundle] = entry;
        }
    }

    ctx.store.cssHash = cssHash;
};
