## RENAMED Requirements

- FROM: `### Requirement: TypeScript + ESM, build-time only`
- TO: `### Requirement: TypeScript + ESM for Node`

## MODIFIED Requirements

### Requirement: TypeScript + ESM for Node
The engine SHALL be authored in strict TypeScript and compiled to ESM in `dist/` for Node.js `^24.12.0 || >=25.2.0`. Consumers SHALL use the built package for static builds or optional server-side document rendering. Static sites need no runtime.

#### Scenario: Consumer installs the built package
- **WHEN** a consumer runs `npm install @nuckty/core`
- **THEN** the package resolves to `dist/` (compiled code under `dist`, plus package metadata, README and license)
- **AND** the bin points at `dist/bin/nuckty.js` and is available through npm scripts or `npx @nuckty/core` after local installation

#### Scenario: Install the release with strict engine checks
- **WHEN** a consumer installs any official package with `engine-strict` enabled
- **THEN** its Node.js range `^24.12.0 || >=25.2.0` excludes 24.11.1, 25.0.0 and 25.1.0 and includes 24.12.0, 25.2.0 and 26.x

## ADDED Requirements

### Requirement: On-demand dependencies
The package root SHALL expose preparation, rendering and encoding alongside existing exports, without a runtime subpath or a second template context. Build tools and parser dependencies SHALL remain external. Direct calls and sitemap generation SHALL load the same private Markdown entry synchronously on demand. The entry SHALL import its dependencies rather than requiring their public entry points directly.

#### Scenario: Render in a worker
- **WHEN** a worker imports the root, registers self-contained templates, renders and encodes bytes with native add-ons disabled
- **THEN** the core loads no third-party code, build stages or Markdown parser

#### Scenario: Synchronous Markdown
- **WHEN** a caller uses `createMarkdown` for the first time
- **THEN** the parser loads synchronously without top-level await or build dependencies and each call creates an independent processor
- **AND** parsing a plain heading does not load the raw HTML postprocessor or its entity decoder

#### Scenario: Concurrent first use
- **WHEN** `createMarkdown` or `generateNginxConfig` first runs while a build or resource preparation loads shared modules
- **THEN** the call returns synchronously, the asynchronous operation completes and subsequent calls still work
- **AND** a build without Markdown sources loads no Markdown parser, server output needs no static HTML validator and portable output needs no nginx generator

#### Scenario: Extension imports a parser dependency
- **WHEN** an extension or an independent caller imports a shared Markdown or HTML dependency while another caller first parses a heading and raw HTML
- **THEN** both calls, sitemap generation and repeated calls succeed without preloading dependencies
- **AND** with a shared installation both paths preserve VFile and VFileMessage identity, deduplicate repeated plugins by reference and honor built-in plugin settings as in rc.6
- **AND** a portable build can project HTML while an extension imports the HTML parser

#### Scenario: Prepare without a build
- **WHEN** a caller resolves a plan and bundles self-contained templates
- **THEN** the core can load esbuild but not the CSS compiler, HTML validator or Markdown parser
- **AND** preparing assets can additionally load the CSS compiler without running page stages
