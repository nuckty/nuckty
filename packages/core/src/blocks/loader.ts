import { pathToFileURL } from 'node:url';
import { existsSync } from 'node:fs';
import * as path from 'node:path';
import { readBemDeclaration } from './bemdecl.js';
import type { Templates } from '../bem/templates.js';
import { registerTemplates } from '../bem/template-context.js';

/** A block module exports its declarations as `templates()`. */
interface BlockModule {
    default?: () => void | Promise<void>;
}

export type BlockDeps = Record<string, string[]>;

/** Preserve declaration order and register each winning template only once. */
export function resolveBlocks(cwd: string, levels: string[], bundles: string[]) {
    const loaded = new Set<string>();
    const blockDeps: BlockDeps = Object.create(null);

    for (const bundle of bundles) {
        const decl = readBemDeclaration(bundle, cwd, levels);
        blockDeps[bundle] = decl;
        for (const block of decl) {
            const entryPath = findBlockEntry(block, cwd, levels);
            if (!entryPath || loaded.has(entryPath)) {
                continue;
            }
            loaded.add(entryPath);
        }
    }

    return { blockDeps, entries: [...loaded] };
}

export async function registerBlocks(templates: Templates, entries: string[]): Promise<void> {
    for (const entryPath of entries) {
        const mod = (await import(pathToFileURL(entryPath).href)) as BlockModule;

        if (typeof mod.default !== 'function') {
            throw new Error(`nuckty: block template "${entryPath}" must export default templates()`);
        }

        await registerTemplates(templates, mod.default);
    }
}

export async function loadBlocks(templates: Templates, cwd: string, levels: string[], bundles: string[]): Promise<BlockDeps> {
    const { blockDeps, entries } = resolveBlocks(cwd, levels, bundles);
    await registerBlocks(templates, entries);

    return blockDeps;
}

/**
 * Search levels (later wins) for `<level>/<block>/<block>.nu.ts`.
 */
function findBlockEntry(block: string, cwd: string, levels: string[]): string | null {
    for (let i = levels.length - 1; i >= 0; i--) {
        const levelDir = path.resolve(cwd, levels[i]!);
        const candidate = path.join(levelDir, block, `${block}.nu.ts`);

        if (existsSync(candidate)) {
            return candidate;
        }
    }
    return null;
}
