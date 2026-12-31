# Build pipeline

Building a site is a programmable pipeline. Phases run in a fixed order, and inside them the engine runs named stages. Stages can be added and wrapped with hooks; duplicate names are rejected. The core invokes this pipeline through `nuckty build`.

## Phases

The pipeline consists of phases — major steps that follow one another:

```
clean → prepare → render → resolve → emit
```

| Phase | What happens |
|---|---|
| `clean` | Clears the output directory |
| `prepare` | Prepares resources: [images](../out/images.md), assets |
| `render` | [Sitemap](sitemap.md), Markdown → [BEMJSON](bemjson.md); builds the CSS and JS bundles |
| `resolve` | Reserved for resolving cross-references and anchors (a placeholder for now) |
| `emit` | [HTML](../out/html.md) and extension outputs; finalization follows this phase |

The order of the phases is fixed — it is the skeleton of the build. The set of stages inside a phase is what the author changes: adds stages and wraps them with hooks.

## Stages

Inside the phases, the work is done by stages — named functions `(ctx) => void | Promise<void>`. Each stage takes data from the build context (`ctx.{cwd, buildDir, outDir, store}`) and writes its result into its fields. The core stages, in execution order:

- `clean` (clean) — clears the output directory.
- `images` (prepare) — copies original images and prepared variants, writes `.build/image-mapping.json`.
- `assets` (prepare) — copies static files (PDF, ZIP, INI, MP4, `robots.txt`) from the configuration and external repositories.
- `sitemap` (render) — parses `sitemap.yml`, converts Markdown into BEMJSON, builds the URL map.
- `css` / `js` (render) — build bundles from dependencies, add a content-hash.
- `resolve` (resolve) — a placeholder, reserved.
- `html` (emit) — applies [templates](templates.md) and turns BEMJSON into HTML.

After all `emit` stages, including extension stages, the build verifies the files of [portable targets](targets.md) (`static` and `static-index`) instead of running server finalizers. Additional files such as `search.json` fail verification. For a regular target without `output`, the finalizers run in this order:

- `compression` — compresses selected nonempty artifact files (Brotli Q11, Gzip 9).
- `htaccess` — generates `.htaccess` in `outDir`.
- `manifest` — writes `manifest.json` with hashes and sizes.
- `nginx` — generates `nginx.conf` in `buildDir`.

Extension emit stages finish before finalization, so their files reach [compression](../out/compression.md) and the manifest. Named before/after hooks also apply to finalizers; unknown hook names fail before cleanup. Emit new files before compression rather than adding them from a later finalizer hook.

## before/after hooks

You can put a hook around any stage:

```ts
env.pipeline.after('html', myStage);
env.pipeline.before('sitemap', addExtraFormat);
env.pipeline.registerStage('search', async (ctx) => {
    if (!ctx.store.currentTarget?.output) {
        await searchStage(ctx);
    }
}, { phase: 'emit' });
```

This is the main extension point of the build. After HTML, a separate stage can build a search index, generate an RSS feed, or post-process the finished artifact. Stage names are unique — registering an already-registered name is an error. For details, see the [pipeline extension](ext/pipeline.md).

## Build context

Stages communicate through `ctx` — the build context:

- `ctx.cwd` — the root of the user's project.
- `ctx.configDir` — the directory holding `sitemap.yml` and configuration files.
- `ctx.buildDir` — the shared `.build/` workspace; after a multi-target build it contains the last target's intermediate results. `nuckty serve` keeps its own configuration in `.build/serve/<target>/`.
- `ctx.outDir` — the final artifact (`site/`) that gets published to the server.
- `ctx.store` — storage shared between stages: the sitemap, images, bundle hashes.

Stages do not call each other directly. They read from and write to the shared storage, and the pipeline guarantees the execution order. Each stage must respect the shared data contract and the results it needs from earlier stages.

## Code, not declarative config

The pipeline is code, not YAML. A stage and a hook are typed functions. Hence the benefits:

- the compiler checks that a stage matches its contract;
- the editor suggests the `ctx` fields;
- build extensions are written in plain TypeScript, not a separate configuration language: there is nothing to relearn, and no config-language limits on what an extension can do.

When `config-nuckty.ts` runs out of options and you need something nontrivial (a custom stage, a special order, a conditional build), you write it as extension code instead of complicating `config-nuckty.ts`. For details, see the [extensions](ext/index.md) section.

## One document in Node.js

Starting with `1.0.0-rc.7`, an application can build one page from its own data without a sitemap. This example assumes a `ru` target with an `index` bundle containing styles. Substitute your own names. Run preparation from the project root before starting workers:

```js
import { resolveDocumentPlan, prepareDocument } from '@nuckty/core';

const plan = await resolveDocumentPlan({ cwd: process.cwd(), target: 'ru' });
await prepareDocument(plan, { releaseDir: 'releases/v1' });
```

`resolveDocumentPlan` loads trusted configuration and extensions, selects [levels](blocks/levels.md), reads [dependencies](blocks/deps.md) and locates templates just like `nuckty build`. Relative paths resolve from `cwd`. Keep the sources unchanged during preparation.

`prepareDocument` returns `DocumentAssets`. Both branches run in a temporary sibling of `releaseDir`. On failure the core waits for both operations and removes the temporary directory. On success it installs `releaseDir` with one rename. Choose a fresh path for each version under a directory you control. The application switches versions after the new worker starts successfully.

If you need only one part, call `prepareAssets(plan, { publicDir, privateDir })` or `prepareTemplates(plan, privateDir)`. The first runs the `images`, `assets`, `css` and `js` stages and returns `DocumentAssets`. The second returns the path to `register.mjs` and writes `register.d.mts` alongside it for NodeNext. Use separate, non-nested directories and an empty `publicDir`. When calling these functions separately, handle cleanup on failure yourself. Preparation skips the document handler, hooks and finalizers. Use `nuckty build` for portable link projection and verification.

In the worker, load the private manifest and registration module from the same version. This example assumes your `document.mjs` sits next to the worker module and exports `makeDocument`, which builds a tree from a model and assets.

```js
import { readFile } from 'node:fs/promises';
import { createRenderer } from '@nuckty/core';
import register from './releases/v1/private/register.mjs';
import { makeDocument } from './document.mjs';

const manifest = new URL('./releases/v1/private/document-assets.json', import.meta.url);
const { version, assets, files } = JSON.parse(await readFile(manifest, 'utf8'));
if (version !== 1) {
    throw new Error('Unknown document manifest');
}
const renderer = await createRenderer(register);
export const buildPage = model => renderer.renderDocument(makeDocument(model, assets));
export const stylesheet = files[assets.css.index.url].file;
```

In `DocumentManifest`, `assets` provides references for your tree. `files` maps URL pathnames without query strings or fragments to files relative to `public/`. For example, `/<hash>.css` maps to `file: 'css/<hash>.css'` for a regular target. For `/_i<hash>`, `file` points to the original and `avif` and `webp` identify available variants. Select only allowed map entries instead of turning an incoming URL into a file path. Never expose `private/`. Routing, representation selection, HTTP and caching belong to the application.

Use the same `@nuckty/core` version for preparation and execution. The nu.ts templates can import `block`, `b` and `attributes` from `@nuckty/core`. Create one renderer per worker and version. It registers the default Markdown templates before yours. Relative imports such as `./my%20tag.js` resolve to the JavaScript file if present and otherwise to its TypeScript sibling in a TypeScript module. CommonJS helpers can use `require` for Node built-ins.

The worker and the registration module must import the same copy of the core. If you assemble the worker environment by hand, copy the package’s `package.json` and the entire `dist/` directory. Regenerate the registration module after upgrading the core.

npm installs dependencies as usual. Importing the core, rendering a prepared tree and encoding bytes require no third-party packages or native add-ons. Planning and template preparation need esbuild. Asset preparation loads Lightning CSS only when compiling stylesheets. Extensions and templates can load their own dependencies.

`createMarkdown()` loads its [private parser](markdown.md) on first use, even while an extension imports the same libraries. Both `createMarkdown()` and `generateNginxConfig()` work synchronously, even on their first call during `runBuild()` or `prepareAssets()`. The core loads the HTML validator only for portable output and the nginx generator only for server output or a direct call.

Each `templates()` call and the callback passed to `createRenderer` have separate registration scopes. A synchronous return or exception closes the scope immediately. For asynchronous declarations, use an `async` function or return a native Promise created during the call. You can register after multiple `await` expressions. Once the Promise fulfills or rejects, even saved selectors and queued microtasks can no longer register templates. If you return a previously created Promise directly, the loader waits for it and propagates errors, but declaration access ends on return. To keep access while waiting, use `async () => { await ready; block('card')({ tag: 'article' }); }`.

The engine copies nested BEMJSON data from static mode values for each use, including plain objects, `Map` and `Set` from another `node:vm` context. Changing the result of `next()` does not change the static declaration, even if the template throws. The engine does not isolate callback closures, application class instances (including `Map` and `Set` subclasses) or data supplied by the caller. Keep request data out of shared objects.

`renderDocument` synchronously applies templates and serializes the result to HTML with `<!doctype html>` and two trailing newlines. For [compression](../out/compression.md), call `await encode(Buffer.from(html), 'br')` with `encode` from `@nuckty/core`. It accepts a `Uint8Array` and returns a `Promise<Buffer>`: unchanged bytes (`identity`), Brotli quality 11 (`br`) or Gzip level 9 with OS byte 255 (`gzip`).
