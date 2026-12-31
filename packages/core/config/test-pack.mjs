/** Build the real tarball, then run each loading probe in a fresh consumer process. */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'nuckty-pack-'));
const consumer = join(root, 'consumer пример');
const isolated = join(root, 'isolated');
const core = 'node_modules/@nuckty/core';
const probe = 'package-loading.mjs';
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));

function run(cwd, phase, ...flags) {
    execFileSync(process.execPath, ['--no-experimental-strip-types', ...flags, probe, phase], { cwd });
}

try {
    mkdirSync(consumer);
    writeFileSync(join(consumer, 'package.json'), '{"private":true}');
    execFileSync('npm', ['pack', '--silent', '--pack-destination', consumer]);
    execFileSync('npm', ['install', '--registry=https://registry.npmjs.org', '--ignore-scripts', '--no-audit', '--no-fund', `./nuckty-core-${version}.tgz`], { cwd: consumer });
    cpSync(join(import.meta.dirname, probe), join(consumer, probe));
    run(consumer, 'prepare');
    run(consumer, 'worker', '--no-addons');
    run(consumer, 'markdown', '--no-addons');
    execFileSync('tsc', ['--strict', '--noEmit', '--skipLibCheck', 'false', '--module', 'NodeNext', '--target', 'es2022',
        '--typeRoots', resolve('../../node_modules/@types'), '--types', 'node', 'worker.mts'], { cwd: consumer });

    for (const file of [probe, `${core}/package.json`, `${core}/dist`, 'a/release/private/register.mjs', 'a/site']) {
        cpSync(join(consumer, file), join(isolated, file), { recursive: true });
    }
    run(isolated, 'isolated', '--no-addons');
} finally {
    rmSync(root, { recursive: true, force: true });
}
