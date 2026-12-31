---
"@nuckty/core": minor
---

Require Node.js `^24.12.0 || >=25.2.0` for the core and all official extensions. Prepare document assets and templates independently. Use `createRenderer` and `encode` from `@nuckty/core` without loading build tools or the Markdown parser. Keep synchronous Markdown and nginx calls safe during concurrent builds and asset preparation. Isolate the standalone Markdown parser from extension imports. Builds still share installed remark plugins; standalone plugins see private copies of VFile and built-ins.
