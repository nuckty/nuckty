/** Build the real tarball, then run each loading probe in a fresh consumer process. */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const local = process.argv.includes('--local');
const consumer = mkdtempSync(join(local ? process.cwd() : tmpdir(), 'consumer пример-'));
const isolated = mkdtempSync(join(tmpdir(), 'nuckty-isolated-'));
const core = 'node_modules/@nuckty/core';
const probe = 'package-loading.mjs';
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));

function run(cwd, phase, ...flags) {
    execFileSync(process.execPath, ['--no-experimental-strip-types', ...flags, probe, phase], { cwd });
}

try {
    writeFileSync(join(consumer, 'package.json'), '{"private":true}');
    const archive = `./nuckty-core-${version}.tgz`;
    execFileSync('npm', ['pack', '--silent', '--pack-destination', consumer, ...(local ? ['--ignore-scripts'] : [])]);

    if (local) {
        // npm test has just built dist. Resolve dependencies from the locked workspace without network access.
        mkdirSync(join(consumer, core), { recursive: true });
        execFileSync('tar', ['-xzf', archive, '-C', core, '--strip-components=1'], { cwd: consumer });
    } else {
        execFileSync('npm', ['install', '--registry=https://registry.npmjs.org', '--engine-strict', '--ignore-scripts', '--no-audit', '--no-fund', archive, 'unist-util-visit@5.2.0', 'vfile@6.0.3', 'vfile-message@4.0.3'], { cwd: consumer });
    }
    cpSync(join(import.meta.dirname, probe), join(consumer, probe));
    for (const dependency of ['unist-util-visit', 'unified', 'remark-gfm', 'vfile', 'entities/decode', 'parse5', 'entities/escape']) {
        run(consumer, dependency);
    }
    run(consumer, 'independent', '--no-addons');
    run(consumer, 'portable');
    run(consumer, 'build');
    run(consumer, 'assets');
    run(consumer, 'empty', '--no-addons');
    run(consumer, 'prepare');
    // An existing async loader and runBuild's synchronous TS hooks must coexist.
    execFileSync(process.execPath, ['--import', import.meta.resolve('tsx'), '--input-type=module', '-e',
        `import { runBuild } from '@nuckty/core'; await runBuild({ command: 'build', cwd: process.cwd() });`], { cwd: join(consumer, 'a') });
    run(consumer, 'worker', '--no-addons');
    run(consumer, 'markdown', '--no-addons');
    cpSync(join(import.meta.dirname, 'fixtures/markdown-plugin.mts'), join(consumer, 'markdown-plugin.mts'));
    execFileSync('tsc', ['--ignoreConfig', '--strict', '--skipLibCheck', 'false', '--module', 'NodeNext', '--target', 'es2022',
        '--typeRoots', resolve('../../node_modules/@types'), '--types', 'node', 'worker.mts', 'markdown-plugin.mts'], { cwd: consumer });
    run(consumer, 'typed');
    cpSync(join(import.meta.dirname, 'browser-entry.test.mjs'), join(consumer, 'config/browser-entry.test.mjs'));
    execFileSync(process.execPath, ['--test', 'config/browser-entry.test.mjs'], { cwd: consumer });

    for (const file of [probe, `${core}/package.json`, `${core}/dist`, 'a/release/private/register.mjs', 'a/site']) {
        cpSync(join(consumer, file), join(isolated, file), { recursive: true });
    }
    run(isolated, 'isolated', '--no-addons');
} finally {
    rmSync(consumer, { recursive: true, force: true });
    rmSync(isolated, { recursive: true, force: true });
}
