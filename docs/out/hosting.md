# Hosting configuration

## Offline use and GitHub Pages

Starting with `1.0.0-rc.6`, add these [targets](../how/targets.md) to `targets` in `config/config-nuckty.ts`. They share sources but write to separate directories:

```ts
static: {
    configDir: 'config/', outDir: 'dist/static/', host: 'example.org', lang: 'en',
    output: { type: 'static', basePath: '/repo/' },
},
'static-index': {
    configDir: 'config/', outDir: 'dist/static-index/', host: 'example.org', lang: 'en',
    output: { type: 'static-index', basePath: '/repo/' },
},
```

Set `lang` for each target. Targets do not inherit the language of `main`. Target names are arbitrary. `output.type` selects the format. `nuckty build` builds all targets. Omit `output` for the default behavior.

- `nuckty build static` for HTTP. Serve the contents of `dist/static/` at `/` or `/repo/` with directory indexes enabled. No rewrite rules are needed. Preview with [nuckty serve static](../ext/command/serve.md).
- `nuckty build static-index` for disk. Move the entire `dist/static-index/` directory and open `index.html` or, for a declared `/docs/install` route, `docs/install/index.html`.

Both formats have the same tree and assets. From `/docs/install`, links home and to `/docs/usage` point to `../../` and `../usage/` over HTTP, or `../../index.html` and `../usage/index.html` on disk. Queries, fragments and external URLs are preserved.

The [sitemap](../how/sitemap.md) must include `/`. Use root-relative routes in templates and source links in Markdown. The engine resolves anchors before computing relative paths. CSS and JS bundles, original [images](images.md) and prepared variants sit at the root with 16 hexadecimal digits and a file extension. The browser loads the original. Write `url()` relative to the source CSS file, even when an imported stylesheet references an image on another level.

`basePath` sets the preview and search engine URL prefix, not relative link paths. It defaults to `/`. Include both leading and trailing slashes, with no empty segments, `.` or `..`, query or fragment. With `host` set, `root` emits `https://example.org/repo/a/b/` as the canonical URL. Each hreflang entry uses its own target settings. These URLs do not replace local navigation or connect language directories on disk.

Declare `/404` to generate `404.html` without shared styles, scripts or publication metadata. Keep local links and external resources off this page: Pages retains the requested URL for errors. In SVG, use fragments such as `#icon` or `data:` URLs for resources. An `<a>` link to an external page is allowed. Browsers do not automatically display this page for missing local files.

Use classic scripts with `defer` as in `root`. Browsers may block modules, `fetch`, fonts or other requests over `file:`. Do not disable security checks. Avoid `<base>` and move `url()` references and quoted image paths in `image-set()` into a bundle. An `image-set()` containing only gradients can stay inline. The engine rewrites links inside `<noscript>` but leaves examples inside `<pre>` and `<code>`, CSS string literals and custom scripts unchanged. `validate` includes nested pages. `deploy-ftp` requires the default output. Portable builds omit `compression`, `htaccess`, `manifest` and `nginx`. Hooks for these stages are incompatible with portable builds.

### GitHub Actions example

This example is inactive. Only after updating dependencies and checking the lockfile, select GitHub Actions in Pages settings, protect the `github-pages` environment and save the example as `.github/workflows/pages.yml` in your project. Run manually from trusted `main`: the `deploy` job publishes `dist/static/`.

```yaml
name: Publish portable site
on: workflow_dispatch
permissions:
  contents: read
concurrency: pages
jobs:
  build:
    if: github.ref == 'refs/heads/main'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          persist-credentials: false
      - uses: actions/setup-node@v4
        with:
          node-version: '^24.12.0'
      - run: npm ci
      - run: npm exec --offline -- nuckty build static
      - uses: actions/upload-pages-artifact@v3
        with:
          path: dist/static
  deploy:
    needs: build
    runs-on: ubuntu-latest
    environment: github-pages
    permissions:
      pages: write
      id-token: write
    steps:
      - uses: actions/deploy-pages@v4
```

## Default output

At build time, nuckty generates a separate configuration for each class of hosting. The artifact supports local nginx and Apache shared hosting with FTP. Apache must allow `.htaccess` overrides and provide the required rewrite, header and MIME modules. The [hosting decision](../why/hosting.md) explains why.

## Two files

| File | Where it goes | For which hosting |
|---|---|---|
| `nginx.conf` | `buildDir/` | nginx hosting and integration checks |
| `.htaccess` | `outDir/` (published with the artifact) | Shared hosting with Apache and mod_rewrite |

A configuration generator builds both files: it emits the lines directly, without template engines like Nunjucks. There is nothing to write by hand.

A target without `output` generates `nginx.conf`, including when you only need the Apache artifact; portable targets omit it. What a multi-target `nuckty build` leaves in `buildDir/` therefore depends on the last target, because each target starts by cleaning `.build/`: a portable last target leaves no config — a full rc.6 starter build ending with `static-index` drops the file — while a last target without `output` rebuilds it, as in a two-target ru+en site build. To restore the file after a portable last target, rebuild `main` alone. The nginx config generator rejects filesystem paths containing a dollar sign (`$`) or control characters. The generated config writes `/tmp/nginx-logs/<logPrefix>_access.log` and `<logPrefix>_error.log`; `logPrefix` in `site.json` defaults to `nuckty`. It includes the first existing `mime.types` of `/etc/nginx/`, `/opt/homebrew/etc/nginx/` and `/usr/local/etc/nginx/`; without one, it uses the Linux path on Linux and in CI and the Apple silicon Homebrew path elsewhere.

## What's inside

The configuration handles five tasks. nginx and Apache inspect negotiation headers using their respective configuration syntax.

### 1. Choosing a compression codec

By the `Accept-Encoding` header, the server picks the directory with the pre-compressed file — `brotli/` first, then `gzip/`. In nginx, direct access to these directories is closed off. This abbreviated map shows priority only; the generated map also rejects zero-quality (`q=0`) encodings:

```nginx
map $http_accept_encoding $compression_dir {
    default   "";
    "~*\bbr\b"    "brotli/";
    "~*\bgzip\b"  "gzip/";
}
```

For details, see [compression](compression.md).

### 2. Choosing an image format

The server serves the first existing format in order for a single address: AVIF → WebP → the original:

```nginx
location ~ ^/_i([a-f0-9]+)$ {
    set $hash $1;
    try_files $avif_dir/$hash.avif $webp_dir/$hash.webp /png/$hash.png /jpg/$hash.jpg /jpg/$hash.jpeg /svg/$hash.svg /$hash.gif /webp/$hash.webp =404;
}
```

Both servers inspect `Accept`: AVIF and WebP variants require an explicit supported format with nonzero `q`. nginx maps it to `$avif_dir` and `$webp_dir`; Apache uses rewrite conditions. The server then tries the original. A WebP-only original also works without `Accept`. Responses include `Vary: Accept`.

### 3. Flat addresses

The engine stores the hierarchical path `/how/bemjson` on disk as `how_bemjson.html`. On request, the server converts the path into a flat filename:

```nginx
# /a/b/c → a_b_c.html (on request, up to 5 levels)
```

The address stays cleanly hierarchical while the file layout stays flat.

Page routes must not occupy the technical namespace: static file extensions (`html`, `css`, `js`, `svg`, `xml`, `jpg`, `jpeg`, `png`, `gif`, `ico`, `avif`, `webp`, `pdf`, `zip`, `ini`, `mp4`), `/brotli` and `/gzip` with descendants, negotiated image URLs `/_i<hex>`, `/robots.txt`, `/manifest.json`, `/__nuckty_404`, and the exact artifact directory roots `/html`, `/css`, `/js`, `/svg`, `/xml`, `/png`, `/jpg`, `/webp`, `/avif`. The build rejects them before emitting any [HTML](html.md) page. Other dotted routes, such as `/release/1.0.0`, are supported. A query mentioning `.html` does not trigger the Apache direct-file restriction.

### 4. Caching

Assets with hashed names receive a long cache lifetime of 10 years:

```
Cache-Control: public, immutable
Expires: +10 years
```

HTML is served with `public, no-cache`: caches may store it, but must revalidate it before reuse. The `Vary: Accept-Encoding` header makes intermediate caches account for the chosen codec.

### 5. Security headers

Basic security headers on HTML responses:

- `X-Frame-Options: SAMEORIGIN`
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`

The same headers apply to the custom HTML 404 page, including its compressed representations.

These headers cover specific browser protections; they do not replace a site-specific security policy.

## Where everything lands

```
site/ (outDir, deployed)
├── html/, css/, js/, avif/, webp/, png/, jpg/, svg/
├── brotli/, gzip/
├── .htaccess          ← travels with the artifact to shared hosting
└── manifest.json      ← publication manifest; nginx and Apache answer 404 for it

.build/ (buildDir, internal)
└── nginx.conf         ← generated nginx configuration; not needed on shared hosting
```

Apache reads `.htaccess` from `outDir`. `nginx.conf` is separate in `buildDir`; the preview extension generates its own `.build/serve/<target>/nginx.conf` and does not automatically use hooks that changed the build file.

A public `.txt` file emitted by an extension is served as `text/plain`, using its accepted Brotli or Gzip copy when available. Nested text files use the flat compressed basename; colliding basenames fail during compression. `robots.txt` remains uncompressed. If no text artifact occupies a dotted page address, its HTML page still uses ordinary page routing.

## What is not there yet

The configuration handles the technical side of delivery: content negotiation, caching, security. Redirects like `Redirect 301 /old /new` are not part of it — they are added through the `after` hook of the `htaccess` and `nginx` stages (see [pipeline extensions](../how/ext/pipeline.md)). This is deliberate: redirects are the site's job, not the engine's.
