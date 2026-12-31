/**
 * ESM loader hook — lets `nuckty` import TypeScript extensions (and the
 * consumer `config-nuckty.ts`) under plain Node 24, without tsx.
 *
 * Why this exists: TypeScript's `NodeNext` convention has authors write
 * `import './foo.js'` inside `.ts` files (the `.js` is the *post-compile*
 * target). Node 24 can execute `.ts` but does not resolve a `.js` specifier
 * inside a `.ts` module back to a `.ts` file — it looks for the literal `.js`
 * and fails with `ERR_MODULE_NOT_FOUND`. tsx papers over this; the standalone
 * `nuckty` CLI must not depend on tsx, so this loader does the same job with
 * `esbuild` (already a core dependency):
 *
 *   resolve — a relative `.js` import whose `.ts` sibling exists is rewritten
 *     to the `.ts` file URL (format `module`).
 *   load — a `.ts` URL is transformed to ESM via `esbuild.transform` and
 *     returned as source.
 *
 * CLI commands register synchronous hooks before loading configuration.
 * Builds and document planning scope the same transformations to one call.
 *
 * @module bin/loader
 */

import { transformSync } from 'esbuild';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Resolve hook: rewrite a relative `.js` import to its `.ts` sibling ONLY when
 * (a) the importing module is itself a `.ts` file (the NodeNext authoring
 * convention this hook exists for), and (b) the literal `.js` does NOT exist
 * on disk, so a `.js` parent importing `./mod.js` always gets the real JavaScript.
 */
export function resolve<C extends { parentURL?: string | undefined }, T>(
    specifier: string,
    context: C,
    nextResolve: (specifier: string, context: C) => T,
) {
    const url = typescriptSibling(specifier, context.parentURL);

    return url ? { url, format: 'module', shortCircuit: true } : nextResolve(specifier, context);
}

export function typescriptSibling(specifier: string, parent = ''): string | undefined {
    const parentIsTs = parent.startsWith('file:') && new URL(parent).pathname.endsWith('.ts');
    if (parentIsTs && (specifier.startsWith('./') || specifier.startsWith('../'))) {
        const imported = new URL(specifier, parent);
        if (imported.pathname.endsWith('.js')) {
            const jsPath = fileURLToPath(imported);
            imported.pathname = imported.pathname.slice(0, -3) + '.ts';
            if (!existsSync(jsPath) && existsSync(fileURLToPath(imported))) {
                return imported.href;
            }
        }
    }

    return undefined;
}

/** Load hook: transpile `.ts` URLs to ESM via esbuild; pass through everything else. */
export function load<C, T>(url: string, context: C, nextLoad: (url: string, context: C) => T) {
    return loadTypeScript(url) ?? nextLoad(url, context);
}

/** The temporary in-process hooks used by document planning are synchronous. */
export function loadTypeScript(url: string) {
    if (!url.startsWith('file:') || !new URL(url).pathname.endsWith('.ts')) {
        return undefined;
    }
    const filePath = fileURLToPath(url);
    const code = readFileSync(filePath, 'utf8');
    const result = transformSync(code, { loader: 'ts', format: 'esm', sourcefile: filePath });

    return { format: 'module', source: result.code, shortCircuit: true } as const;
}
