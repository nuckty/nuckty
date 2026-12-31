import { AsyncLocalStorage } from 'node:async_hooks';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { loadTypeScript, typescriptSibling } from './bin/loader.js';
import { Pipeline, type BuildContext } from './pipeline/pipeline.js';
import { NucktyEnv } from './env/env.js';
import { loadPlugins } from './env/loader.js';
import { loadConfig } from './env/config.js';
import { allTargets, resolveTarget, type NucktyConfig, type Target } from './targets/config.js';
import { registerBlocks, resolveBlocks } from './blocks/loader.js';
import { loadBuildConfig, type BuildConfigSnapshot } from './utils/build-config.js';
import { preflightOutDirs } from './utils/outdir-preflight.js';
import { externalRepoName } from './utils/external.js';
import { documentTemplates } from './document/render.js';
import { loadStages, loadStatic } from './lazy.js';

async function targetEnvironment(cwd: string, config: NucktyConfig, snapshot: BuildConfigSnapshot) {
    const env = new NucktyEnv();
    await loadPlugins(env, config.ext ?? [], { cwd });

    for (const level of snapshot.levels) {
        env.levels.add(level);
    }

    return env;
}

function documentPlan(cwd: string, target: Target, env: NucktyEnv, snapshot: BuildConfigSnapshot) {
    const levels = env.levels.list();

    return { cwd, target, levels, snapshot, ...resolveBlocks(cwd, levels, snapshot.site.bundles) };
}

export type DocumentPlan = ReturnType<typeof documentPlan>;

async function withTypeScript<T>(load: () => Promise<T>): Promise<T> {
    // Hooks are process-wide. Only handle imports in this build's async chain.
    const engine = new URL('./', import.meta.url).href;
    const active = new AsyncLocalStorage<boolean>();
    const hooks = registerHooks({
        resolve(request, context, next) {
            const url = active.getStore() && typescriptSibling(request, context.parentURL);

            return url && !url.startsWith(engine) ? { url, format: 'module', shortCircuit: true } : next(request, context);
        },
        load(url, context, next) {
            if (!active.getStore()) {
                return next(url, context);
            }
            const transformed = !url.startsWith(engine) && loadTypeScript(url);

            if (transformed) {
                return transformed;
            }
            try {
                return next(url, context);
            } catch (error) {
                // With an async loader (tsx), Node 25.0 rejects the legacy CommonJS
                // null source before next() returns it. Supply the original bytes.
                if (context.format === null && url.startsWith('file:') && url.includes('/node_modules/')
                    && /\.c?js$/.test(url) && error instanceof TypeError && 'code' in error
                    && error.code === 'ERR_INVALID_RETURN_PROPERTY_VALUE' && error.message.endsWith('from the "load" hook but got null.')) {
                    return { format: 'commonjs', source: readFileSync(new URL(url)), shortCircuit: true };
                }
                throw error;
            }
        },
    });

    try {
        return await active.run(true, load);
    } finally {
        hooks.deregister();
        active.disable();
    }
}

export async function resolveDocumentPlan({ cwd, target }: { cwd: string; target?: string }): Promise<DocumentPlan> {
    cwd = path.resolve(cwd);

    return withTypeScript(async () => {
        const config = await loadConfig(cwd);
        const selected = resolveTarget(config, target);
        const snapshot = loadBuildConfig(cwd, selected.configDir);
        const env = await targetEnvironment(cwd, config, snapshot);

        return documentPlan(cwd, selected, env, snapshot);
    });
}

export interface BuildCommand {
    command: 'build';
    target?: string;
    cwd: string;
}

/**
 * Run the `nuckty build` command: resolve target(s), load extensions, and run
 * the pipeline for each target.
 */
export async function runBuild(cmd: BuildCommand): Promise<void> {
    await withTypeScript(async () => {
        const config = await loadConfig(cmd.cwd);
        await runBuildTargets(config, cmd);
    });
}

async function runBuildTargets(config: NucktyConfig, cmd: BuildCommand): Promise<void> {
    const targets: Target[] = cmd.target !== undefined
        ? [resolveTarget(config, cmd.target)]
        : allTargets(config);

    if (targets.length === 0) {
        throw new Error('nuckty: build requires at least one target');
    }

    const declaredTargets = allTargets(config);
    preflightOutDirs(cmd.cwd, targets, declaredTargets.map((target) => target.configDir));
    const snapshots = new Map(declaredTargets.map((target) => [target.name, loadBuildConfig(cmd.cwd, target.configDir)]));
    const prepared: Array<{ target: Target; env: NucktyEnv; snapshot: BuildConfigSnapshot; pipeline: Pipeline }> = [];
    const inputs = declaredTargets.flatMap((target) => {
        const snapshot = snapshots.get(target.name)!;
        const externalDirs = (snapshot.externalUrls ?? []).map((url) => path.join('external', externalRepoName(url)));
        return [target.configDir, ...snapshot.levels, ...externalDirs];
    });

    for (const target of targets) {
        const snapshot = snapshots.get(target.name)!;
        const env = await targetEnvironment(cmd.cwd, config, snapshot);
        inputs.push(...env.levels.list());
        const pipeline = loadStages().registerDefaultStages(new Pipeline(), target);
        env.pipeline.flush(pipeline);
        pipeline.validateHooks();
        if (target.output && pipeline.stageNames().some(name => ['compression', 'htaccess', 'manifest', 'nginx'].includes(name))) {
            throw new Error(`Server stages are unavailable for static target "${target.name}"`);
        }
        prepared.push({ target, env, snapshot, pipeline });
    }
    preflightOutDirs(cmd.cwd, targets, inputs);
    for (const { target, env, snapshot, pipeline } of prepared) {
        await buildOne(config, target, cmd.cwd, env, snapshot, pipeline);
    }
}

async function buildOne(config: NucktyConfig, target: Target, cwd: string, env: NucktyEnv, snapshot: BuildConfigSnapshot, pipeline: Pipeline): Promise<void> {
    const { entries, blockDeps } = documentPlan(cwd, target, env, snapshot);
    const templates = documentTemplates();
    await registerBlocks(templates, entries);

    const buildDir = path.join(cwd, '.build');
    const outDir = path.join(cwd, target.outDir);
    const ctx: BuildContext = {
        cwd,
        configDir: path.join(cwd, target.configDir),
        buildDir,
        outDir,
        target: target.name,
        env,
        templates,
        store: { allTargets: allTargets(config), currentTarget: target, blockDeps, configSnapshot: snapshot },
        cache: new Map(),
    };
    if (target.lang) {
        ctx.lang = target.lang;
    }

    await pipeline.run(ctx);
    await pipeline.finalize(ctx);
    if (target.output) {
        const { verifyStatic } = await loadStatic();
        await verifyStatic(ctx);
    }

    process.stdout.write(`nuckty: built target "${target.name}" → ${target.outDir}\n`);
}
