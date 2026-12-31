/**
 * Default build stages. Content stages run in phases; finalizers run after every
 * phase, so files written by extension emit stages are compressed, published by
 * `.htaccess` and listed in the manifest. Finalizers keep named before/after hooks.
 * @module stages/index
 */

import type { Pipeline, Stage, BuildContext } from '../pipeline/pipeline.js';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { sitemapStage } from './sitemap.js';
import { cssStage, jsStage, imagesStage, assetsStage } from './resources.js';
import { loadServer } from '../lazy.js';
import { htmlStage } from './html.js';

/**
 * Clear output and build intermediates before a fresh build. Preserve `serve/`,
 * the previews' runtime directory, so a running preview can still be stopped.
 */
export const cleanStage: Stage<BuildContext> = async (ctx: BuildContext): Promise<void> => {
    await fs.mkdir(ctx.buildDir, { recursive: true });
    for (const entry of await fs.readdir(ctx.buildDir)) {
        if (entry !== 'serve') {
            await fs.rm(path.join(ctx.buildDir, entry), { recursive: true, force: true });
        }
    }
    await fs.rm(ctx.outDir, { recursive: true, force: true });
    await fs.mkdir(ctx.outDir, { recursive: true });
};

/** Hook point of the resolve phase; the default build has no work here. */
const resolveStage: Stage<BuildContext> = async (): Promise<void> => {
};

/** Register the default stages in phase order and the finalizers in their fixed order. */
export function registerDefaultStages(pipeline: Pipeline, target?: import('../targets/config.js').Target): Pipeline {
    pipeline.registerStage('clean', cleanStage, { phase: 'clean' });
    pipeline.registerStage('images', imagesStage, { phase: 'prepare' });
    pipeline.registerStage('assets', assetsStage, { phase: 'prepare' });
    pipeline.registerStage('sitemap', sitemapStage, { phase: 'render' });
    pipeline.registerStage('css', cssStage, { phase: 'render' });
    pipeline.registerStage('js', jsStage, { phase: 'render' });
    pipeline.registerStage('resolve', resolveStage, { phase: 'resolve' });
    pipeline.registerStage('html', htmlStage, { phase: 'emit' });

    if (!target?.output) {
        loadServer().registerFinalizers(pipeline);
    }

    return pipeline;
}
