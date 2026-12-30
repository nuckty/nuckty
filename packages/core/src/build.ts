import path from 'node:path';
import { Pipeline, type BuildContext } from './pipeline/pipeline.js';
import { NucktyEnv } from './env/env.js';
import { loadPlugins } from './env/loader.js';
import { loadConfig } from './env/config.js';
import { allTargets, resolveTarget, type NucktyConfig, type Target } from './targets/config.js';
import { verifyStatic } from './stages/static.js';
import { registerDefaultStages } from './stages/index.js';
import { loadBlocks } from './blocks/loader.js';
import { loadBuildConfig, type BuildConfigSnapshot } from './utils/build-config.js';
import { preflightOutDirs } from './utils/outdir-preflight.js';
import { externalRepoName } from './utils/external.js';
import { Templates } from './bem/templates.js';
import { runWithTemplates } from './bem/template-context.js';
import markdownTemplates from './markdown/templates.js';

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
    const config = await loadConfig(cmd.cwd);
    await runBuildTargets(config, cmd);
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
        const env = new NucktyEnv();
        await loadPlugins(env, config.ext ?? [], { cwd: cmd.cwd });
        const snapshot = snapshots.get(target.name)!;
        for (const level of snapshot.levels) {
            env.levels.add(level);
        }
        inputs.push(...env.levels.list());
        const pipeline = registerDefaultStages(new Pipeline(), target);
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
    // Each build owns its template collection. The loader invokes block
    // declarations inside a scoped context read by the public `block()` API.
    const templates = new Templates();
    runWithTemplates(templates, markdownTemplates);

    // Load blocks by BEM deps (bemdecl-driven). Bundles come from
    // config/site.json. `blockDeps` (the per-bundle entity lists) feeds the
    // CSS/JS stages so they bundle by deps without re-reading the bemdecl files.
    const bundles = snapshot.site.bundles;
    const blockDeps = bundles.length > 0
        ? await loadBlocks(templates, cwd, env.levels.list(), bundles)
        : {};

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
        await verifyStatic(ctx);
    }

    process.stdout.write(`nuckty: built target "${target.name}" → ${target.outDir}\n`);
}
