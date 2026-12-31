import { AsyncLocalStorage } from 'node:async_hooks';
import type { Templates } from './templates.js';

const CONTEXT_KEY = Symbol.for('nuckty.templates.context');
const shared = globalThis as typeof globalThis & Record<symbol, unknown>;

export interface TemplateScope {
    templates?: Templates;
}

function getContext(): AsyncLocalStorage<TemplateScope> {
    const existing = shared[CONTEXT_KEY];

    if (existing instanceof AsyncLocalStorage) {
        return existing as AsyncLocalStorage<TemplateScope>;
    }

    const context = new AsyncLocalStorage<TemplateScope>();

    shared[CONTEXT_KEY] = context;

    return context;
}

export function runWithTemplates<T>(templates: Templates, callback: () => T): T {
    return getContext().run({ templates }, callback);
}

/** Detached tasks inherit the store, so revoke the shared scope on settlement. */
export async function registerTemplates(templates: Templates, register: () => void | Promise<void>): Promise<void> {
    const scope: TemplateScope = { templates };

    try {
        const pending = getContext().run(scope, register);

        if (pending) {
            await pending;
        }
    } finally {
        delete scope.templates;
    }
}

export function currentScope(): TemplateScope | undefined {
    return getContext().getStore();
}
