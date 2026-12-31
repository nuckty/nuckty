## ADDED Requirements

### Requirement: Independent document preparation
The core SHALL resolve target levels and dependencies once and allow assets and template registration to be prepared independently.

#### Scenario: Prepare without page content
- **WHEN** the caller prepares assets and templates without a sitemap
- **THEN** the public directory contains resources, while private output contains a versioned document asset manifest and an ESM registration module

#### Scenario: Prepare TypeScript sources in plain Node
- **WHEN** configuration, extensions or templates import a relative `.js` from TypeScript
- **THEN** preparation uses the real JavaScript file when present and otherwise resolves the TypeScript sibling as the CLI does
- **AND** the generated `register.mjs` has a matching `register.d.mts` for strict NodeNext consumers

#### Scenario: Resolve template dependencies
- **WHEN** an ESM template imports a relative URL with encoded spaces or a CommonJS helper requiring a Node built-in
- **THEN** the prepared module and the CLI use the same helper and produce the same HTML

#### Scenario: Template bindings
- **WHEN** a template declares or imports `require` or `createNodeRequire`
- **THEN** the bundle preserves the binding without colliding with the loader for CommonJS helpers

#### Scenario: Resolve resources by public URL
- **WHEN** the application reads `private/document-assets.json`
- **THEN** version 1 contains `assets` for the document builder and `files` keyed by URL pathname, with a primary `file` and optional `avif` and `webp` paths relative to the resource directory
- **AND** no private files or HTTP policy are included in the map

### Requirement: Atomic document preparation
The core SHALL prepare both branches in a temporary sibling of a new release directory, wait for both branches even on failure and rename the complete directory once on success.

#### Scenario: Either preparation fails
- **WHEN** one or both branches fail
- **THEN** preparation rejects after removing its staging directory without installing a partial release

#### Scenario: Destination already exists
- **WHEN** the caller selects an existing file, link or directory
- **THEN** preparation refuses to replace it

### Requirement: Node document runtime
The runtime SHALL render one tree with isolated templates and encode bytes using the same settings as the static build without loading build tools.

#### Scenario: Concurrent registration
- **WHEN** two renderers register different declarations for one block concurrently
- **THEN** each renderer uses only its own declarations and the default Markdown templates

#### Scenario: Registration settles
- **WHEN** registration returns, resolves, throws or rejects
- **THEN** neither saved selectors nor inherited asynchronous contexts can add declarations afterwards

#### Scenario: Individual module boundaries
- **WHEN** a callback or a template module returns a native Promise created during the call
- **THEN** declarations remain possible through multiple awaits and Promise adoption until settlement, but not in later microtasks, even before the loader resumes
- **AND** both loaders close synchronous modules on return, independently of other modules

#### Scenario: Previously created Promise
- **WHEN** a callback returns a Promise created before the call
- **THEN** declaration access ends on return and the loader still awaits that Promise and propagates rejection

#### Scenario: Mutable static modes
- **WHEN** a template mutates nested BEMJSON data from a static mode through `next()` and returns or throws
- **THEN** subsequent nodes and renders start from the original declaration in both the CLI and the runtime

#### Scenario: Static data from another realm
- **WHEN** a static mode contains plain or null-prototype objects, arrays or built-in collections from another realm
- **THEN** each read isolates the data including nested aliases and cycles
- **AND** custom instances including subclasses retain their identity and private fields without invoking their constructors

#### Scenario: Reuse a renderer after an error
- **WHEN** a worker renders another tree after a template throws
- **THEN** both template resolution and HTML serialization run synchronously with fresh per-call state and the same document framing as the static build

#### Scenario: Encode a document
- **WHEN** the caller selects identity, br or gzip
- **THEN** the result is unchanged bytes, Brotli quality 11 or gzip level 9 with OS byte 255 respectively
