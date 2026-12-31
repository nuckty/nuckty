import { createRequire } from 'node:module';
import type { MarkdownOptions, MarkdownResult } from './markdown/remark.js';

// On Node 24/25 require(esm) can encounter a half-linked dependency of import().
// Link stages synchronously on demand: they share downloads and slugs with Markdown,
// and the server finalizer with generateNginxConfig. No top-level await.
const require = createRequire(import.meta.url);
type Remark = typeof import('./markdown/remark.js');
type Nginx = typeof import('./stages/nginx.js');
type Html = typeof import('./markdown/html-postprocess.js');
let html: Html | undefined;
let remark: Remark | undefined;
let nginx: Nginx | undefined;

export function loadRemark(): Remark {
    remark ??= require('./markdown/remark.js') as Remark;

    return remark;
}

export function createMarkdown(options: MarkdownOptions = {}): { render: (src: string) => MarkdownResult } {
    return loadRemark().createMarkdown(options);
}

export const postprocessHtml: Html['postprocessHtml'] = (value, env) => {
    html ??= require('./markdown/html-postprocess.js') as Html;

    return html.postprocessHtml(value, env);
};

export const generateNginxConfig: Nginx['generateNginxConfig'] = (root, ...args) => {
    nginx ??= require('./stages/nginx.js') as Nginx;

    return nginx.generateNginxConfig(root, ...args);
};

export const loadStages = (): typeof import('./stages/index.js') => require('./stages/index.js');
export const loadResources = (): typeof import('./stages/resources.js') => require('./stages/resources.js');
export const loadServer = (): typeof import('./stages/server.js') => require('./stages/server.js');
export const loadStatic = () => import('./stages/static.js');

export const loadConfig: typeof import('./env/config.js').loadConfig = async cwd =>
    (await import('./env/config.js')).loadConfig(cwd);

export const loadPlugins: typeof import('./env/loader.js').loadPlugins = async (env, ext, options) =>
    (await import('./env/loader.js')).loadPlugins(env, ext, options);

type Build = typeof import('./build.js');
type Preparation = typeof import('./document/prepare.js');

export const runBuild: Build['runBuild'] = async command =>
    (await import('./build.js')).runBuild(command);

export const resolveDocumentPlan: Build['resolveDocumentPlan'] = async options =>
    (await import('./build.js')).resolveDocumentPlan(options);

export const prepareDocument: Preparation['prepareDocument'] = async (plan, options) =>
    (await import('./document/prepare.js')).prepareDocument(plan, options);

export const prepareAssets: Preparation['prepareAssets'] = async (plan, dirs) =>
    (await import('./document/prepare.js')).prepareAssets(plan, dirs);

export const prepareTemplates: Preparation['prepareTemplates'] = async (plan, privateDir) =>
    (await import('./document/prepare.js')).prepareTemplates(plan, privateDir);
