import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { promises as fs, createReadStream } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import { createServer as createControl, connect } from 'node:net';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { assertArtifactPath, type Target } from '@nuckty/core';

const types: Record<string, string> = {
    '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
    '.avif': 'image/avif', '.webp': 'image/webp', '.ico': 'image/x-icon', '.mp4': 'video/mp4', '.pdf': 'application/pdf',
    '.zip': 'application/zip', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json', '.xml': 'application/xml',
};

/** A project-local socket, not an HTTP shutdown endpoint or a trusted PID. */
async function controlPath(cwd: string, name: string): Promise<string> {
    const root = await fs.realpath(cwd);
    const directory = path.join(root, '.build', 'serve');
    const id = createHash('sha256').update(`${root}\0${name}`).digest('base64url').slice(0, 16);
    const file = path.join(directory, `${id}.s`);
    await assertArtifactPath(root, file);
    if (process.platform === 'win32') {
        return `\\\\.\\pipe\\nuckty-${id}`;
    }
    const relative = path.relative(process.cwd(), file);

    return relative.length < file.length ? relative : file;
}

// The second link identifies the socket we created, even after an abrupt exit.
// Claim that inode-specific link before removing a refused endpoint: a second
// recovery must not unlink a replacement listener.
async function socketIdentity(file: string): Promise<string> {
    const stat = await fs.lstat(file, { bigint: true });
    if (!stat.isSocket() || stat.uid !== BigInt(process.getuid!())) {
        throw new Error('Not an owned preview socket');
    }

    return `${stat.dev}.${stat.ino}`;
}

async function contact(file: string, stop: boolean): Promise<boolean> {
    let identity: string | undefined;
    if (process.platform !== 'win32') {
        try {
            identity = await socketIdentity(file);
        } catch (error) {
            return (error as NodeJS.ErrnoException).code === 'ENOENT';
        }
        if (await socketIdentity(`${file}.${identity}`) !== identity) {
            return false;
        }
    }
    const socket = connect(file);
    socket.setTimeout(2000, () => socket.destroy(new Error('Static preview stop timed out')));
    try {
        await once(socket, 'connect');
        if (!stop) {
            return false;
        }
        socket.write('stop\n');
        const [reply] = await once(socket, 'data');

        return String(reply) === 'stopped\n';
    } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (identity && code === 'ECONNREFUSED' && await socketIdentity(file) === identity) {
            await fs.unlink(`${file}.${identity}`);
            await fs.unlink(file);

            return true;
        }

        return code === 'ENOENT';
    } finally {
        socket.destroy();
    }
}

export async function stopStatic(cwd: string, name: string): Promise<boolean> {
    return contact(await controlPath(cwd, name), true);
}

function segments(raw: string, prefixLength: number): string[] {
    const parts = raw.slice(1).split('/').map(decodeURIComponent);
    if (!raw.startsWith('/') || parts.some((part, i) => (!part && i < parts.length - 1)
        || (i >= prefixLength && (part.startsWith('.') || /[\\/:\x00-\x1f]/.test(part))))) {
        throw new Error('Invalid preview path');
    }

    return parts;
}

async function send(root: string, out: string, name: string, res: ServerResponse): Promise<void> {
    const file = path.join(out, name);
    await assertArtifactPath(root, file);
    const stat = await fs.stat(file);
    if (!stat.isFile()) {
        throw new Error('Not a regular file');
    }
    res.setHeader('Content-Type', types[path.extname(file).toLowerCase()] ?? 'application/octet-stream');
    res.setHeader('Content-Length', stat.size);
    if (res.req.method === 'HEAD') {
        res.end();
    } else {
        await pipeline(createReadStream(file), res);
    }
}

export async function serveStatic(cwd: string, target: Target, port: number): Promise<number> {
    const root = await fs.realpath(cwd);
    const out = path.resolve(root, target.outDir);
    const base = target.output?.basePath ?? '/';
    const prefix = base.split('/').slice(1, -1).map(decodeURIComponent);
    const index = path.join(out, 'index.html');
    await assertArtifactPath(root, index);
    if (out === root || !(await fs.stat(index)).isFile()) {
        throw new Error('Build a static target in a separate output directory first');
    }
    const socket = await controlPath(cwd, target.name);
    await fs.mkdir(path.join(root, '.build', 'serve'), { recursive: true });
    const server = createServer(async (req, res) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'no-store');
        if (req.method !== 'GET' && req.method !== 'HEAD') {
            res.writeHead(405, { Allow: 'GET, HEAD' }).end();
            return;
        }
        try {
            const raw = req.url!;
            const pathname = raw.split('?', 1)[0]!;
            const parts = segments(pathname, prefix.length);
            if (!prefix.every((value, i) => parts[i] === value)) {
                res.writeHead(404).end();
                return;
            }
            const name = parts.slice(prefix.length).join('/');
            if (!pathname.endsWith('/')) {
                const file = path.join(out, name);
                await assertArtifactPath(root, file);
                if ((await fs.stat(file)).isDirectory()) {
                    res.writeHead(308, { Location: pathname + '/' + raw.slice(pathname.length) }).end();
                    return;
                }
            }
            await send(root, out, pathname.endsWith('/') ? name + 'index.html' : name, res);
        } catch {
            if (!res.headersSent) {
                res.statusCode = 404;
                await send(root, out, '404.html', res).catch(() => res.end('Not found'));
            }
        }
    });
    const shutdown = (): void => {
        server.close();
        server.closeAllConnections();
    };
    const control = createControl(client => {
        client.setTimeout(2000, () => client.destroy());
        client.on('error', () => client.destroy());
        client.once('data', data => {
            if (String(data) === 'stop\n') {
                server.once('close', () => client.end('stopped\n'));
                shutdown();
            } else {
                client.destroy();
            }
        });
    });
    let owner: string | undefined;
    try {
        if (!await contact(socket, false)) {
            throw new Error(`Preview already running for "${target.name}"`);
        }
        control.listen(socket);
        await once(control, 'listening');
        if (process.platform !== 'win32') {
            await fs.chmod(socket, 0o600);
            const link = `${socket}.${await socketIdentity(socket)}`;
            await fs.link(socket, link);
            owner = link;
        }
        server.listen(port, '127.0.0.1');
        await once(server, 'listening');
        process.once('SIGINT', shutdown);
        process.once('SIGTERM', shutdown);
        process.stdout.write(`nuckty: http://127.0.0.1:${port}${base}\n`);
        await once(server, 'close');

        return 0;
    } finally {
        process.off('SIGINT', shutdown);
        process.off('SIGTERM', shutdown);
        if (control.listening) {
            await new Promise<void>(resolve => control.close(() => resolve()));
        }
        if (owner) {
            await fs.unlink(owner);
        }
    }
}
