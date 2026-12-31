import { lstatSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { typescriptSibling } from '../bin/loader.js';
import type { DocumentPlan } from '../build.js';
import { Templates } from '../bem/templates.js';
import { NucktyEnv } from '../env/env.js';
import type { BuildContext } from '../pipeline/pipeline.js';
import { assertArtifactPath } from '../stages/artifact-path.js';
import { assetsStage } from '../stages/assets.js';
import { cssStage } from '../stages/css.js';
import { documentAssets } from '../stages/html.js';
import { imagesStage, outputSubdirFor } from '../stages/images.js';
import { jsStage } from '../stages/js.js';
import { canonicalPath, overlaps } from '../utils/outdir-preflight.js';
import type { DocumentAssets } from './document.js';

interface DocumentDirs {
    publicDir: string;
    privateDir: string;
}

function destinations(cwd: string, dirs: DocumentDirs): DocumentDirs {
    const publicDir = path.resolve(cwd, dirs.publicDir);
    const privateDir = path.resolve(cwd, dirs.privateDir);

    if (overlaps(canonicalPath(publicDir), canonicalPath(privateDir))) {
        throw new Error('Public and private directories must be separate');
    }

    return { publicDir, privateDir };
}

function requireNew(dir: string): void {
    if (lstatSync(dir, { throwIfNoEntry: false })) {
        throw new Error(`Document preparation requires a new output directory: ${dir}`);
    }
}

/** One sibling rename installs the entire release, never a half-prepared pair. */
export async function prepareDocument(plan: DocumentPlan, { releaseDir }: { releaseDir: string }): Promise<DocumentAssets> {
    const destination = path.resolve(plan.cwd, releaseDir);
    requireNew(destination);
    const parent = path.dirname(destination);
    await mkdir(parent, { recursive: true });
    const stage = await mkdtemp(path.join(parent, '.nuckty-'));
    const dirs = { publicDir: path.join(stage, 'public'), privateDir: path.join(stage, 'private') };

    try {
        const [assets, templates] = await Promise.allSettled([
            prepareAssets(plan, dirs),
            prepareTemplates(plan, dirs.privateDir),
        ]);

        if (assets.status === 'rejected') {
            throw assets.reason;
        }
        if (templates.status === 'rejected') {
            throw templates.reason;
        }
        requireNew(destination);
        await rename(stage, destination);

        return assets.value;
    } catch (error) {
        await rm(stage, { recursive: true, force: true });
        throw error;
    }
}

async function directory(cwd: string, dir: string): Promise<string> {
    const root = path.resolve(cwd, dir);
    await assertArtifactPath(root);
    await mkdir(root, { recursive: true });

    return realpath(root);
}

/** Run only the built-in resource stages. Never clean caller-owned directories. */
export async function prepareAssets(plan: DocumentPlan, dirs: DocumentDirs): Promise<DocumentAssets> {
    const { cwd, target, snapshot, blockDeps } = plan;
    const { publicDir, privateDir } = destinations(cwd, dirs);
    const outDir = await directory(cwd, publicDir);
    const metadata = await directory(cwd, privateDir);

    if (overlaps(outDir, metadata)) {
        throw new Error('Public and private directories must be separate');
    }

    const manifest = path.join(metadata, 'document-assets.json');

    if ((await readdir(outDir)).length || lstatSync(manifest, { throwIfNoEntry: false })) {
        throw new Error('Document assets require an empty resource directory and a new manifest');
    }
    const env = new NucktyEnv();

    for (const level of plan.levels) {
        env.levels.add(level);
    }

    const buildDir = await mkdtemp(path.join(metadata, '.build-'));
    const ctx: BuildContext = {
        cwd, outDir, buildDir, env,
        configDir: path.resolve(cwd, target.configDir),
        target: target.name,
        templates: new Templates(),
        store: { currentTarget: target, configSnapshot: snapshot, blockDeps },
        cache: new Map(),
    };

    try {
        for (const stage of [imagesStage, assetsStage, cssStage, jsStage]) {
            await stage(ctx);
        }
    } finally {
        await rm(buildDir, { recursive: true, force: true });
    }

    const assets = documentAssets(ctx);
    const data: DocumentManifest = { version: 1, assets, files: resourceFiles(ctx, assets) };
    await writeFile(manifest, JSON.stringify(data), { flag: 'wx', mode: 0o600 });

    return assets;
}

/** URL pathnames map to representations relative to publicDir, never to build inputs. */
export interface DocumentManifest {
    version: 1;
    assets: DocumentAssets;
    files: Record<string, { file: string; avif?: string; webp?: string }>;
}

function resourceFiles({ store }: BuildContext, assets: DocumentAssets): DocumentManifest['files'] {
    const files: DocumentManifest['files'] = {};
    const portable = store.currentTarget?.output !== undefined;

    for (const kind of ['css', 'js'] as const) {
        for (const { url, filename } of Object.values(assets[kind])) {
            files[url] = { file: portable ? filename : `${kind}/${filename}` };
        }
    }
    for (const [name, image] of Object.entries(store.imageStats ?? {})) {
        const folder = portable ? '' : outputSubdirFor(`.${image.format}`, '');
        const entry: DocumentManifest['files'][string] = { file: path.posix.join(folder, name) };
        files[`/${image.ref}`] = entry;

        for (const format of ['avif', 'webp'] as const) {
            if (image[format] && image.format !== format) {
                entry[format] = path.posix.join(portable ? '' : format, `${image.hash}.${format}`);
            }
        }
    }
    const names = [...Object.values(assets.videos), ...Object.keys(store.downloads ?? {}), ...(store.configFiles ?? [])];

    for (const name of names) {
        files[`/${encodeURIComponent(name)}`] = { file: name };
    }

    return files;
}

/** Bundle application code, but keep the template API in the worker's runtime. */
export async function prepareTemplates(plan: DocumentPlan, privateDir: string): Promise<string> {
    const dir = await directory(plan.cwd, privateDir);
    const file = path.join(dir, 'register.mjs');
    const imports = plan.entries.map((entry, i) => `import t${i} from ${JSON.stringify(entry)};`);
    const calls = plan.entries.map((_, i) => `await registerTemplateModule(t${i});`);
    const result = await build({
        stdin: {
            contents: ["import { registerTemplateModule } from '@nuckty/core/runtime';", ...imports, 'export default async function register() {', ...calls, '}'].join('\n'),
            resolveDir: plan.cwd,
        },
        // Bundled CommonJS helpers still need require for external Node built-ins.
        banner: { js: `import { createRequire as createNodeRequire } from 'node:module'; const require = createNodeRequire(import.meta.url);` },
        bundle: true,
        write: false,
        format: 'esm',
        platform: 'node',
        target: 'node24',
        logLevel: 'silent',
        plugins: [{
            name: 'nuckty-runtime',
            setup(builder) {
                builder.onResolve({ filter: /^@nuckty\/core(\/runtime)?$/ }, () => ({
                    path: '@nuckty/core/runtime', external: true,
                }));
                builder.onResolve({ filter: /^\.\.?\/.*%/ }, args => {
                    if (args.kind !== 'import-statement' && args.kind !== 'dynamic-import') {
                        return;
                    }
                    const parent = pathToFileURL(args.importer).href;
                    const url = new URL(typescriptSibling(args.path, parent) ?? args.path, parent);

                    return { path: fileURLToPath(url), suffix: url.search + url.hash };
                });
            },
        }],
    });
    const declaration = `import type { Register } from '@nuckty/core/runtime';\ndeclare const register: Register;\nexport default register;\n`;
    await writeFile(path.join(dir, 'register.d.mts'), declaration, { flag: 'wx', mode: 0o600 });
    await writeFile(file, result.outputFiles[0]!.contents, { flag: 'wx', mode: 0o600 });

    return file;
}
