import { AsyncLocalStorage } from 'node:async_hooks';
import { promiseHooks } from 'node:v8';
import type { Templates } from './templates.js';

const CONTEXT_KEY = Symbol.for('nuckty.templates.context');
const shared = globalThis as typeof globalThis & Record<symbol, unknown>;

export interface TemplateScope {
    templates?: Templates;
    parent?: TemplateScope;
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

export function activeTemplates(scope: TemplateScope): Templates {
    if (!scope.templates) {
        throw new Error('nuckty/bem: block() can only be called while loading templates');
    }

    return scope.parent ? activeTemplates(scope.parent) : scope.templates;
}

type Registration = () => void | Promise<void>;

export function registerTemplates(templates: Templates, register: Registration): Promise<void> {
    return invoke({ templates }, register);
}

/** Each bundled entry gets its own lifetime, bounded by the outer registration. */
export function registerTemplateModule(register: Registration): Promise<void> {
    const parent = currentScope();

    return invoke({ templates: activeTemplates(parent), parent }, register);
}

async function invoke(scope: TemplateScope, register: Registration): Promise<void> {
    // A reaction (including await/finally) can run after detached microtasks.
    // Only promises born during this call have an observable settlement boundary.
    const pending = new WeakSet<Promise<unknown>>();
    let result: void | Promise<void>;
    const stopInit = promiseHooks.onInit(promise => { pending.add(promise); });
    const stopSettled = promiseHooks.onSettled(promise => {
        pending.delete(promise);

        if (promise === result) {
            delete scope.templates;
        }
    });

    try {
        try {
            result = getContext().run(scope, register);
        } finally {
            stopInit();
        }
        if (result && pending.has(result)) {
            await result;
            return;
        }
    } finally {
        delete scope.templates;
        stopSettled();
    }
    // Still propagate completion and errors from already settled or older promises.
    if (result) {
        await result;
    }
}

export function currentScope(): TemplateScope {
    const scope = getContext().getStore();

    if (!scope) {
        throw new Error('nuckty/bem: block() can only be called while loading templates');
    }

    return scope;
}
