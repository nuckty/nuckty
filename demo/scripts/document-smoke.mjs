/** Run from an isolated demo consumer with installed packages, not workspace links. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { prepareDocument, resolveDocumentPlan } from '@nuckty/core';
import { createRenderer, encode } from '@nuckty/core/runtime';

const plan = await resolveDocumentPlan({ cwd: process.cwd(), target: 'default' });
const assets = await prepareDocument(plan, { releaseDir: 'release' });
const { version, files } = JSON.parse(await readFile('release/private/document-assets.json', 'utf8'));
assert.equal(version, 1);
for (const { url } of [assets.css.page, assets.js.page]) {
    assert.ok((await readFile(`release/public/${files[url].file}`)).length);
}
const { default: register } = await import('./release/private/register.mjs');
const renderer = await createRenderer(register);
const html = renderer.renderDocument({ block: 'demo-note', content: 'A & B' });
assert.equal(html, '<!doctype html><section class=demo-note>A &amp; B</section>\n\n');
assert.deepEqual(await encode(Buffer.from(html), 'identity'), Buffer.from(html));
