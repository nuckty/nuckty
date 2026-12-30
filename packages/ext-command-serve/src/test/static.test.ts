import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { mkdir, writeFile, mkdtemp, symlink, rm, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import type { CommandArgs } from '@nuckty/core';
import { serve, stop } from '../index.js';

for (const [type, basePath] of [['static', '/repo/'], ['static', '/.preview/'], ['static-index', '/']] as const) {
    test(`Node preview: ${type} at ${basePath} serves only the mounted artifact and stops without nginx`, { timeout: 15000 }, async t => {
        const cwd = await mkdtemp(path.join(tmpdir(), 'nu-http-'));
        const site = path.join(cwd, 'site');
        const reservation = createServer().listen(0, '127.0.0.1');
        await once(reservation, 'listening');
        const address = reservation.address();
        assert.ok(address && typeof address === 'object');
        const port = address.port;
        reservation.close();
        await once(reservation, 'close');
        const args: CommandArgs = { cwd, config: { targets: { [type]: { configDir: 'config', outDir: 'site', output: { type, basePath } } } }, positional: [type], flags: { port: String(port) } };
        const origin = `http://127.0.0.1:${port}`;
        const url = origin + basePath;
        let started: () => void;
        const ready = new Promise<void>(resolve => { started = resolve; });
        t.mock.method(process.stdout, 'write', (message: string) => {
            assert.ok(message.includes(url));
            started();

            return true;
        });
        t.mock.method(process.stderr, 'write', () => true);
        await mkdir(path.join(site, 'a/b'), { recursive: true });
        await writeFile(path.join(site, 'index.html'), 'home');
        await writeFile(path.join(site, 'a/b/index.html'), 'nested');
        await writeFile(path.join(site, 'app.js'), 'script');
        await writeFile(path.join(site, 'a.css'), 'style');
        await writeFile(path.join(site, 'photo.avif'), 'photo');
        await writeFile(path.join(site, '404.html'), 'error');
        await writeFile(path.join(cwd, 'outside'), 'private');
        await symlink(path.join(cwd, 'outside'), path.join(site, 'linked'));
        await symlink(cwd, path.join(site, 'alias'));
        const running = serve(args);
        try {
            await Promise.race([ready, running.then(code => { throw new Error(`early exit: ${code}`); })]);
            assert.equal((await fetch(url)).status, 200);
            assert.equal(await (await fetch(url + 'a/b/?query')).text(), 'nested');
            assert.equal((await fetch(url + 'a/b?x')).url, url + 'a/b/?x');
            if (basePath !== '/') {
                assert.equal((await fetch(origin)).status, 404);
                assert.equal((await fetch(url.slice(0, -1))).url, url);
            }
            for (const [name, mime] of [['app.js', 'text/javascript'], ['a.css', 'text/css'], ['photo.avif', 'image/avif']] as const) {
                const head = await fetch(url + name, { method: 'HEAD' });
                assert.ok(head.headers.get('content-type')?.startsWith(mime));
                assert.equal(await head.text(), '');
            }
            assert.equal((await fetch(url, { method: 'POST' })).status, 405);
            for (const name of ['a/', 'a/missing/file', 'linked', 'alias/outside', 'bad%2Fname', '%', '.hidden']) {
                const response = await fetch(url + name);
                assert.equal(response.status, 404);
                assert.equal(await response.text(), 'error');
            }
            await rm(path.join(site, '404.html'));
            assert.equal(await (await fetch(url + 'missing')).text(), 'Not found');
            assert.equal(await serve(args), 1, 'a second preview of this target is rejected');
            await writeFile(path.join(site, 'index.html'), 'updated');
            assert.equal(await (await fetch(url)).text(), 'updated');
            if (basePath === '/repo/') {
                const config = { targets: { [type]: { configDir: 'config', outDir: 'site' } } };
                assert.equal(await stop({ ...args, config }), 0);
                await assert.rejects(fetch(url));
            }
        } finally {
            assert.equal(await stop({ ...args, positional: type === 'static' ? [] : [type] }), 0);
            assert.equal(await running, 0);
            assert.equal(await stop(args), 0);
            await rm(cwd, { recursive: true, force: true });
        }
        await assert.rejects(fetch(url));
    });
}

test('static stop refuses a linked runtime directory', async t => {
    const cwd = await mkdtemp(path.join(tmpdir(), 'nu-stop-'));
    t.mock.method(process.stderr, 'write', () => true);
    try {
        await symlink(cwd, path.join(cwd, '.build'));
        assert.equal(await stop({ cwd, positional: [], flags: {}, config: { targets: {
            preview: { configDir: 'config', outDir: 'site', output: { type: 'static' } },
        } } }), 1);
    } finally {
        await rm(cwd, { recursive: true, force: true });
    }
});

test('Unix preview recovers its abandoned socket without replacing unrelated files', { skip: process.platform === 'win32', timeout: 15000 }, async t => {
    const cwd = await mkdtemp(path.join(tmpdir(), 'nu-hup-'));
    const runtime = path.join(cwd, '.build/serve');
    const args: CommandArgs = { cwd, positional: ['pages'], flags: {}, config: { targets: {
        pages: { configDir: 'config', outDir: 'site', output: { type: 'static' } },
    } } };
    t.mock.method(process.stderr, 'write', () => true);
    await mkdir(path.join(cwd, 'site'));
    await writeFile(path.join(cwd, 'site/index.html'), 'home');
    const abandon = async () => {
        const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e',
            `import { serveStatic } from './src/static.ts'; await serveStatic(${JSON.stringify(cwd)}, { name: 'pages', outDir: 'site' }, 0);`]);
        try {
            const [message] = await Promise.race([once(child.stdout, 'data'), once(child, 'exit')]);
            assert.match(String(message), /http:/);
            child.kill('SIGHUP');
            await once(child, 'exit');
        } finally {
            if (child.exitCode === null && child.signalCode === null) {
                child.kill();
            }
        }
    };
    try {
        await abandon();
        const socket = path.join(runtime, (await readdir(runtime)).find(name => name.endsWith('.s'))!);
        assert.equal(await stop(args), 0);
        assert.deepEqual(await readdir(runtime), []);
        await abandon();
        const { serveStatic } = await import('../static.js');
        const { resolveTarget } = await import('@nuckty/core');
        const target = resolveTarget(args.config, 'pages');
        let ready: () => void;
        const started = new Promise<void>(resolve => { ready = resolve; });
        t.mock.method(process.stdout, 'write', () => { ready(); return true; });
        const running = serveStatic(cwd, target, 0);
        await Promise.race([started, running]);
        try {
            await assert.rejects(serveStatic(cwd, target, 0));
        } finally {
            assert.equal(await stop(args), 0);
            await running;
        }
        await writeFile(socket, 'unrelated');
        assert.equal(await stop(args), 1);
        await assert.rejects(serveStatic(cwd, target, 0));
        assert.equal(await readFile(socket, 'utf8'), 'unrelated');
    } finally {
        await rm(cwd, { recursive: true, force: true });
    }
});
