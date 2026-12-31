import type { Pipeline } from '../pipeline/pipeline.js';
import { compressionStage } from './compression.js';
import { htaccessStage } from './htaccess.js';
import { manifestStage } from './manifest.js';
import { nginxStage } from './nginx.js';

export function registerFinalizers(pipeline: Pipeline): void {
    // `.htaccess` is part of the artifact, so it precedes the manifest scan;
    // nginx.conf goes to the build directory and comes last.
    pipeline.registerFinalizer('compression', compressionStage);
    pipeline.registerFinalizer('htaccess', htaccessStage);
    pipeline.registerFinalizer('manifest', manifestStage);
    pipeline.registerFinalizer('nginx', nginxStage);
}
