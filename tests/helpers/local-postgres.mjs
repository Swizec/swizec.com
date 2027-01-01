// Disposable local PostgreSQL cluster on a Unix socket. All connection
// options are explicit so tests never target the configured site database.
import { after, before } from 'node:test';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

export function localPostgres(setup) {
    let directory;
    let server;

    before(async () => {
        directory = await mkdtemp(join(tmpdir(), 'pg-'));
        const data = join(directory, 'data');
        await run('initdb', ['-D', data, '-A', 'trust', '--no-locale', '-E', 'UTF8']);
        server = spawn('postgres', ['-D', data, '-h', '', '-k', directory], {
            stdio: ['ignore', 'ignore', 'pipe'],
        });
        await new Promise((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error('Local Postgres startup timed out')), 15000);
            server.once('error', (error) => { clearTimeout(timeout); reject(error); });
            server.once('exit', (code) => { clearTimeout(timeout); reject(new Error(`Postgres exited: ${code}`)); });
            server.stderr.on('data', (chunk) => {
                if (chunk.toString().includes('database system is ready to accept connections')) {
                    clearTimeout(timeout);
                    resolve();
                }
            });
        });
        await setup({ execute, client });
    });

    after(async () => {
        if (server && server.exitCode === null) {
            const stopped = once(server, 'exit');
            server.kill('SIGTERM');
            await stopped;
        }
        if (directory) await rm(directory, { recursive: true, force: true });
    });

    async function execute(statement, options = ['-At']) {
        const { stdout } = await run('psql', [
            '-X', '-w', '-h', directory, '-U', userInfo().username,
            '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', ...options, '-c', statement,
        ]);
        return stdout.trim();
    }

    // Independent connections exercise concurrent upserts. Run the exact
    // top-level SQL (Postgres forbids nested data-modifying CTEs). The tests
    // only return simple scalar columns, hashes and rate-limit bucket keys.
    function client() {
        return async (strings, ...values) => {
            const statement = strings.reduce((text, part, i) => {
                if (i === 0) return part;
                const value = values[i - 1];
                const literal = typeof value === 'number' ? String(value) : "'" + value.replaceAll("'", "''") + "'";
                return text + literal + part;
            }, '');
            const output = await execute(statement, ['-Aq', '-P', 'footer=off', '-F', '\u001f']);
            const [header, ...lines] = output.split('\n');
            const columns = header.split('\u001f');
            const rows = lines.map(line => Object.fromEntries(line.split('\u001f').map((value, i) => {
                if (value === 't' || value === 'f') return [columns[i], value === 't'];
                return [columns[i], /^\d+$/.test(value) ? Number(value) : value];
            })));
            return { rows };
        };
    }

    return { execute, client };
}
