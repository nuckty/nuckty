# Getting started

Download the starter, build a first page and edit its text. Then add pages and blocks of your own. For details, see [How to use](index.md).

## Requirements

To build the rc.7 starter, use **Node.js 24.x from 24.12.0, 25.x from 25.2.0, or 26 and later**. You also need **npm** and public npm access for dependencies. Install nginx to preview with `npm run serve`; the build itself does not need it.

## 1. Download the starter

<a href="/nuckty-starter.zip" download>Download nuckty-starter.zip</a>

Extract the archive and open `nuckty-starter` in a terminal:

```bash
cd nuckty-starter
npm install
```

`package.json` pins exact versions of `@nuckty/core`, the `root` document wrapper and the `serve` preview commands from public npm. Follow the [catalog](../ext/index.md) to install other extensions at compatible versions.

## 2. Build and preview the page

Before building, check the targets in `config/config-nuckty.ts` of the archive you downloaded: the starter changes between releases. Up to and including 1.0.0-rc.5 it packs a single `main` target — `npm run build` builds `site/` and nothing else. From 1.0.0-rc.6 on the config lists three targets (step 4); those who need the portable `static` and `static-index` outputs install that or a later release. The `main` build also writes `.build/nginx.conf`, a ready nginx configuration for `site/` (see [hosting configuration](../out/hosting.md)); after a multi-target `npm run build` the portable targets' cleanup has rebuilt `.build/`, so run `npm run build -- main` to get the file back. The generator rejects paths containing a dollar sign (`$`) or control characters; choose a project directory without them.

```bash
npm run build
npm run serve
```

After a local install, npm scripts can invoke `nuckty` directly. In a terminal, use `npx @nuckty/core …`.

Open `http://localhost:8080`. The build wrote `site/html/index.html`, and nginx serves it at `/`. To stop the preview, run `npm run stop` in another terminal from the same directory.

## 3. Edit the content

Open `content/index.md`, replace the heading and add a paragraph:

```md
# My first website

This page is built with nuckty: Markdown → BEMJSON → HTML.
```

Run `npm run build` and reload the page. The server keeps serving files from `site/`, so a content edit does not require restarting it.

## 4. Explore the configuration

`config/config-nuckty.ts` of the 1.0.0-rc.6 starter lists three [targets](targets.md) — one entry per built site. `main` is the regular website in `site/`; `static` and `static-index` add [portable output](../out/hosting.md) for GitHub Pages and offline use. In releases up to 1.0.0-rc.5 the config has a single `main` entry, so the snippet below is what to expect from rc.6 on:

```ts
import { defineNucktyConfig } from '@nuckty/core';

export default defineNucktyConfig({
    targets: { main: { configDir: 'config/', outDir: 'site/', lang: 'en', host: 'localhost' },
        static: { configDir: 'config/', outDir: 'dist/static/', lang: 'en', output: { type: 'static', basePath: '/repo/' } },
        'static-index': { configDir: 'config/', outDir: 'dist/static-index/', lang: 'en', output: { type: 'static-index' } } },
    ext: ['@nuckty/ext-block-root', '@nuckty/ext-command-serve'],
});
```

`npm run build` builds every configured target; `npm run build -- main` builds only one and works in every release. The named `static` build needs rc.6 or later; on the main-only rc.5 starter it fails with `nuckty: unknown target "static"`.

`root` provides the [HTML document wrapper](../out/html.md); `serve` provides preview and stop commands. `site.json` selects the `page` bundle. Its declaration in `blocks/page/page.bemdecl.js` lists the blocks:

```js
module.exports = ['root'];
```

## 5. Add a page

Create `content/about.md` and add an About entry to `config/sitemap.yml`. Append it as the last entry of the existing `sitemap:` list, with the same two-space indent as the other entries; do not replace the list or delete its records — pages link to them from Markdown, and a sitemap without a linked page breaks the build.

```yaml
  - About [/about, about.md]
```

After a build, the page is available at `/about`. Link to it from the first page as `[About](about.md)`; the engine substitutes its URL from the [sitemap](sitemap.md).

## Build output

```text
site/
├── html/                  ← pages
├── css/                   ← content-hashed styles
├── svg/                   ← logo
├── brotli/                ← Brotli copies
├── gzip/                  ← Gzip copies
├── .htaccess              ← Apache configuration
└── manifest.json          ← sizes and hashes for publication
```

The artifact can be copied to a compatible server. Apache must provide the required modules and allow `.htaccess` overrides; see [hosting configuration](../out/hosting.md).

## What's next

- [Data model: BEMJSON](bemjson.md) — blocks, elements and modifiers.
- [nu.ts templates](templates.md) — define your block's markup.
- [Markdown](markdown.md) — links, anchors and constructs.
- [Extensions](ext/index.md) — add capabilities.
