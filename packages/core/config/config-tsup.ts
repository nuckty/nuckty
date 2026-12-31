import { defineConfig } from 'tsup';

export default defineConfig({
    entry: {
        index: 'src/index.ts',
        'markdown/remark': 'src/markdown/remark.ts',
        'markdown/html-postprocess': 'src/markdown/html-postprocess.ts',
        'stages/index': 'src/stages/index.ts',
        'stages/resources': 'src/stages/resources.ts',
        'stages/server': 'src/stages/server.ts',
        'stages/nginx': 'src/stages/nginx.ts',
        'stages/static': 'src/stages/static.ts',
        browser: 'src/browser.ts',
        'bin/nuckty': 'src/bin/nuckty.ts',
        // ESM loader (resolve + load hooks) registered by the CLI so `nuckty`
        // imports `.ts` extensions/config under plain Node without tsx. See
        // `src/bin/loader.ts` for why. esbuild must stay external: it ships a
        // native binary and resolves as a core dependency at runtime.
        'bin/loader': 'src/bin/loader.ts',
    },
    format: ['esm'],
    target: 'node24',
    platform: 'node',
    outDir: 'dist',
    dts: false,
    sourcemap: true,
    clean: false, // tsc may have already written .d.ts into dist/
    shims: true,
    splitting: true,
    // Keep the engine out of the bin bundle: the bin imports `../index.js`
    // at runtime. Inlining it would duplicate
    // template state across two bundles. The shared scoped context keeps
    // declarations bound to the active build. Keeping `../index.js` external
    // also leaves the bin as a thin shim around one engine instance.
    external: ['../index.js', 'esbuild'],
});
