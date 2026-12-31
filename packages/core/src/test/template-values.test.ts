import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBlockFor } from '../bem/api.js';
import { Templates } from '../bem/templates.js';
import { render } from '../bem/render.js';
import type { BemNode } from '../bem/types.js';

for (const element of [false, true]) {
    test(`${element ? 'element' : 'block'} modifier refinement clears an old value without mutating the original`, () => {
        const templates = new Templates();
        const block = createBlockFor(templates);
        const base = element ? block('button').elem('icon') : block('button');
        const original = base.mod('theme', 'dark');
        original({ tag: 'i' });
        const refined = original.mod('busy');
        refined({ tag: 'b' });
        const originalNode: BemNode = element
            ? { block: 'button', elem: 'icon', elemMods: { theme: 'dark' } }
            : { block: 'button', mods: { theme: 'dark' } };

        assert(render(originalNode, { templates }).startsWith('<i'));
        for (const value of [true, 'working'] as const) {
            const node: BemNode = element
                ? { block: 'button', elem: 'icon', elemMods: { busy: value } }
                : { block: 'button', mods: { busy: value } };

            assert(render(node, { templates }).startsWith('<b'));
        }
    });
}

test('undefined mode results clear source fields and leave other nodes unchanged', () => {
    const templates = new Templates();
    createBlockFor(templates)('private')({ content: () => undefined, mix: () => undefined, js: () => undefined });
    const source: BemNode = { block: 'private', content: 'remove-text', mix: 'remove-class', js: { owner: 'remove-data' } };
    const before = structuredClone(source);
    const resolved = render(source, { templates, output: 'bemjson' });

    assert.deepEqual(resolved, { block: 'private' });
    assert.equal(render({ tag: 'main', content: [source, { tag: 'i', content: 'after' }] }, { templates }), '<main><div class=private></div><i>after</i></main>');
    assert.deepEqual(source, before);
});

test('omitted modes retain source fields while explicit next preserves the fallback', () => {
    const templates = new Templates();
    const block = createBlockFor(templates);
    block('retained')({ tag: 'p' });
    block('next')({ content: (_node, next) => next() });

    assert.equal(render({ block: 'retained', content: 'kept' }, { templates }), '<p class=retained>kept</p>');
    assert.equal(render({ block: 'next', content: 'fallback' }, { templates }), '<div class=next>fallback</div>');
});

test('typed display callbacks clear fields and preserve absent next fallbacks', () => {
    const templates = new Templates();
    const block = createBlockFor(templates);

    block('cleared')({
        tag: () => undefined,
        attrs: () => undefined,
        mods: () => undefined,
        elemMods: () => undefined,
        cls: () => undefined,
        bem: () => undefined,
    });
    block('fallback')({ tag: (_node, next) => next(), attrs: (_node, next) => next() });
    const source: BemNode = { block: 'cleared', attrs: { title: 'remove' }, mods: { private: true }, elemMods: { private: true }, cls: 'remove', bem: false };
    const before = structuredClone(source);

    assert.deepEqual(render(source, { templates, output: 'bemjson' }), { block: 'cleared' });
    assert.equal(render(source, { templates }), '<div class=cleared></div>');
    assert.deepEqual(source, before);
    assert.equal(render({ block: 'fallback' }, { templates }), '<div class=fallback></div>');
});

test('wildcard element selectors refine elements without matching block roots', () => {
    const templates = new Templates();
    const block = createBlockFor(templates);

    block('menu')({ tag: 'ul' });
    block('menu').elem('*')({ tag: 'li' });
    assert.equal(render({ block: 'menu', content: [{ elem: 'item', content: 'A' }, { elem: 'label', content: 'B' }] }, { templates }), '<ul class=menu><li class=menu__item>A<li class=menu__label>B</ul>');
    assert.equal(render({ block: 'other', elem: 'item' }, { templates }), '<div class=other__item></div>');
    const global = new Templates();

    createBlockFor(global)('*').elem('*')({ tag: 'b' });
    assert.equal(render({ block: 'other' }, { templates: global }), '<div class=other></div>');
    assert.equal(render({ block: 'other', elem: 'item' }, { templates: global }), '<b class=other__item></b>');
});

test('static output data belongs to one fold even when a stronger mode throws', () => {
    const templates = new Templates();
    const block = createBlockFor(templates);
    const format = () => 'label';
    const props = { format, missing: undefined, count: 1n, created: new Date(0) };
    const content = [{ block: 'label', attrs: { role: 'note' }, props }];
    block('card')({ attrs: { role: 'note' }, content, mix: [{ block: 'base', mods: { active: true } }] });
    block('card')({
        attrs(node, next) {
            const attrs = next()!;

            if (node.props?.['update']) {
                attrs['title'] = 'Alpha';
            }

            return attrs;
        },
        wrap(node, next) {
            const card = next();
            assert(Array.isArray(card.content) && Array.isArray(card.mix));
            const label = card.content[0] as BemNode;
            assert.deepEqual(label.props, props);
            assert.notEqual(label.props, props);

            if (node.props?.['update']) {
                label.attrs!['title'] = 'Alpha';
                (label.props!['created'] as Date).setTime(1);
                card.mix.push('added');

                if (node.props['fail']) {
                    throw new Error('bad card');
                }
            }

            return { tag: 'section', content: card };
        },
    });
    const fresh = { block: 'card' };
    const html = render(fresh, { templates });

    for (const fail of [false, true]) {
        const update = () => render({ ...fresh, props: { update: true, fail } }, { templates });

        if (fail) {
            assert.throws(update, /bad card/);
        } else {
            assert.match(update(), /title=Alpha.*title=Alpha/);
        }
        assert.equal(props.created.getTime(), 0);
        const resolved = render(fresh, { templates, output: 'bemjson' });
        assert.deepEqual(resolved, { tag: 'section', block: '', content: {
            ...fresh, attrs: { role: 'note' }, content, mix: [{ block: 'base', mods: { active: true } }],
        } });
        assert.equal(render(fresh, { templates }), html);
    }
});

test('static props preserve cycles, aliases and collection values', () => {
    const templates = new Templates();
    const pattern = /a/g;
    pattern.lastIndex = 2;
    const items = new Set<unknown>([pattern]);
    items.add(items);
    const sparse: string[] = [];
    sparse.length = 3;
    const props = { items, byName: new Map([['items', items]]), pattern, sparse };
    Object.defineProperty(props, 'hidden', { value: items });
    Object.defineProperty(props, 'lazy', { get() { throw new Error('unexpected access'); } });
    createBlockFor(templates)('box')({ content: { block: 'child', props } });
    const result = render({ block: 'box' }, { templates, output: 'bemjson' }) as BemNode;
    const copied = (result.content as BemNode).props as typeof props;
    assert.notEqual(copied.items, items);
    assert.equal(copied.byName.get('items'), copied.items);
    assert(copied.items.has(copied.items));
    assert(copied.items.has(copied.pattern));
    assert.equal(copied.pattern.lastIndex, 2);
    assert.deepEqual(copied.sparse, sparse);
    assert.equal(Reflect.get(copied, 'hidden'), copied.items);
    assert.throws(() => Reflect.get(copied, 'lazy'), /unexpected access/);
});

test('static content preserves application instances including collection subclasses', () => {
    const templates = new Templates();
    const block = createBlockFor(templates);
    let constructions = 0;

    class Labels extends Map<string, string> {
        #key = 'tag';

        constructor() {
            super([['tag', 'article']]);
            constructions++;
        }

        tag() {
            return this.get(this.#key);
        }
    }
    class Items extends Array<string> {}
    class Keys extends Set<string> {}
    class Created extends Date {}
    class Pattern extends RegExp {}
    const props = { labels: new Labels(), items: new Items(), keys: new Keys(), created: new Created(), pattern: new Pattern('a') };

    block('report')({ content: { block: 'report', elem: 'child', props } });
    block('report').elem('child')({ tag(node) {
        const data = node.props!;
        assert.ok(data.labels instanceof Labels);

        for (const key of Object.keys(props) as (keyof typeof props)[]) {
            assert.equal(data[key], props[key]);
        }

        return data.labels.tag();
    } });
    assert.match(render({ block: 'report' }, { templates }), /<article class=report__child>/);
    assert.equal(constructions, 1);
});

test('foreign static data is isolated after both successful and failed next calls', () => {
    const templates = new Templates();
    const block = createBlockFor(templates);
    const attrs = runInNewContext(`({ role: 'note' })`);
    const props = runInNewContext(`(() => {
        const key = Object.create(null);
        const items = new Set([key]);
        const map = new Map([[key, items]]);
        items.add(map);
        const nested = [map, items, key];
        return { nested, date: new Date(0), pattern: /a/g, opaque: new class extends Map {} };
    })()`);

    block('card')({ attrs, content: { block: 'child', props } });
    block('card')({ attrs(node, next) {
        const data = next()!;

        if (node.props?.['update']) {
            data['title'] = 'Alpha';

            if (node.props['fail']) {
                throw new Error('bad card');
            }
        }

        return data;
    } });
    block('child')({ content(node) {
        const copy = node.props as typeof props;
        const [map, items, key] = copy.nested;
        assert.notEqual(copy.nested, props.nested);
        assert.equal(copy.opaque, props.opaque);
        assert.equal(Object.getPrototypeOf(key), null);
        assert.equal(map.get(key), items);
        assert(items.has(key) && items.has(map));
        assert.equal(copy.date.getTime(), 0);
        assert.equal(copy.pattern.lastIndex, 0);
        assert.equal(key.updated, undefined);
        key.updated = true;
        items.clear();
        map.clear();
        copy.date.setTime(1);
        copy.pattern.lastIndex++;

        return 'ok';
    } });
    const fresh = () => render({ block: 'card' }, { templates });
    const before = fresh();

    for (const fail of [false, true]) {
        const update = () => render({ block: 'card', props: { update: true, fail } }, { templates });

        if (fail) {
            assert.throws(update, /bad card/);
        } else {
            assert.match(update(), /title=Alpha/);
        }
        assert.equal(fresh(), before);
        assert.equal(attrs.title, undefined);
    }
});
