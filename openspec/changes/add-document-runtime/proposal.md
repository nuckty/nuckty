## Why

Serve one document without building the entire site or loading build tools on a request.

## What Changes

Expose independent preparation steps, a Node renderer and byte encoders. Reuse the static build's target resolution, stages and rendering rules.

## Impact

Adds a core subpath and private build artifacts. No change to site output layouts.
