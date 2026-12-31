## Why

Serve one document without building the entire site or loading build tools on a request.

## What Changes

Expose independent preparation steps, a Node renderer and byte encoders. Reuse the static build's target resolution, stages and rendering rules.

## Impact

Add the functions to the package root without a new subpath. Load the Markdown parser, preparation tools and build stages on demand. Preserve the synchronous APIs and the CLI. Require Node.js `^24.12.0 || >=25.2.0` across the release so a private synchronous entry can share dependencies with concurrent imports. Regenerate private registration modules; site output layouts do not change.
