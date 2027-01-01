import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { beforeEach, test } from 'node:test';
import { allowMention, mentionReport, recordMention, setupMentions } from '../lib/webmention-store.ts';
import { webmentions } from '../scripts/webmentions.mjs';
import { articleTargets, receiveMention } from '../lib/webmention.ts';
import { localPostgres } from './helpers/local-postgres.mjs';

const { client, execute } = localPostgres(async ({ client }) => {
    await setupMentions(client());
    await webmentions(['--setup'], client());
});
beforeEach(() => execute('TRUNCATE webmentions, webmention_rate_limits'));

const source = 'https://reader.example/private-path?secret=hidden';
const target = 'https://swizec.com/blog/example';

test('a verified delivery to a legacy URL, retry and retraction flow through to the report', async () => {
    const canonical = articleTargets([{
        _meta: { path: 'blog/example/index' }, published: '2006-04-21', redirect_from: ['/old'],
    }], '');
    async function deliver(html) {
        const jobs = [];
        const response = await receiveMention(new Request('https://swizec.com/webmention', {
            method: 'POST',
            body: new URLSearchParams({ source: 'https://93.184.215.14/essay', target: 'https://swizec.com/old' }),
        }), {
            canonical,
            allow: () => allowMention('client', client()),
            waitUntil: job => jobs.push(job),
            fetch: async () => new Response(html, { headers: { 'Content-Type': 'text/html' } }),
            record: (from, to, active) => recordMention(from, to, active, client()),
        });
        assert.equal(response.status, 202);
        await Promise.all(jobs);
        return mentionReport(client());
    }

    const link = '<a href="' + target + '">Original post</a>';
    assert.deepEqual(await deliver(link), { pairs: 1, targets: 1, hosts: 1 });
    assert.deepEqual(await deliver(link), { pairs: 1, targets: 1, hosts: 1 });
    assert.deepEqual(await deliver('Link removed'), { pairs: 0, targets: 0, hosts: 0 });
});

test('concurrent notifications retain one digest and no source paths, queries, or payloads', async () => {
    await Promise.all(Array.from({ length: 10 }, () =>
        recordMention(source, target + '?tracking=omit#heading', true, client())));
    const stored = JSON.parse(await execute('SELECT json_agg(webmentions) FROM webmentions'));
    assert.equal(stored.length, 1);
    const { created_at, last_seen_at, ...data } = stored[0];
    assert.deepEqual(data, {
        source_digest: createHash('sha256').update(source).digest('hex'),
        source_host: 'reader.example',
        target_url: target,
    });
    assert.ok(Date.parse(last_seen_at) >= Date.parse(created_at));
});

test('the 30-day report counts recently verified active pairs with no identifying output', async () => {
    await recordMention(source, target, true, client());
    await execute("UPDATE webmentions SET created_at = now() - interval '60 days', last_seen_at = now() - interval '31 days'");
    const created = await execute('SELECT created_at FROM webmentions');
    assert.deepEqual(await mentionReport(client()), { pairs: 0, targets: 0, hosts: 0 });
    await recordMention(source, target, true, client());
    assert.equal(await execute('SELECT created_at FROM webmentions'), created);
    await recordMention(source, target + '-second', true, client());
    await recordMention('https://reader.example/another', target, true, client());
    await recordMention('https://elsewhere.test/one', target, true, client());
    const report = await webmentions([], client());
    assert.equal(report, 'Webmentions verified in the last 30 days\nActive pairs: 4\nDistinct articles: 2\nSource hosts: 2');
    await assert.rejects(webmentions(['--unknown'], client()), /Usage/);
    await recordMention(source, target, false, client());
    await recordMention(source, target, false, client());
    assert.deepEqual(await mentionReport(client()), { pairs: 3, targets: 2, hosts: 2 });
});

test('ten requests per hashed client, with no global charges for rejected repeats', async () => {
    const hits = await Promise.all(Array.from({ length: 24 }, () => allowMention('192.0.2.1', client())));
    assert.equal(hits.filter(Boolean).length, 10);
    assert.equal(await execute("SELECT hits FROM webmention_rate_limits WHERE bucket_key = 'global'"), '10');
    assert.match(await execute("SELECT bucket_key FROM webmention_rate_limits WHERE bucket_key <> 'global'"), /^[a-f0-9]{64}$/);
    assert.equal(await allowMention('192.0.2.2', client()), true);
});

test('independent clients cannot overrun the global quota or create more buckets once full', async () => {
    await allowMention('first', client());
    await execute("UPDATE webmention_rate_limits SET hits = 95 WHERE bucket_key = 'global'");
    const hits = await Promise.all(Array.from({ length: 16 }, (_, i) => allowMention(`client-${i}`, client())));
    assert.equal(hits.filter(Boolean).length, 5);
    const count = await execute('SELECT count(*) FROM webmention_rate_limits');
    assert.equal(await allowMention('over-limit', client()), false);
    assert.equal(await execute('SELECT count(*) FROM webmention_rate_limits'), count);
    assert.equal(await execute("SELECT hits FROM webmention_rate_limits WHERE bucket_key = 'global'"), '100');
});

test('cleanup removes at most 100 expired buckets and leaves active quotas intact', async () => {
    await execute(`INSERT INTO webmention_rate_limits
        SELECT 0, 'old-' || n, 1 FROM generate_series(1, 150) AS n`);
    await allowMention('active', client());
    assert.equal(await execute('SELECT count(*) FROM webmention_rate_limits WHERE window_id = 0'), '50');
    await allowMention('active', client());
    assert.equal(await execute('SELECT count(*) FROM webmention_rate_limits WHERE hits = 2'), '2');
    await execute('UPDATE webmention_rate_limits SET window_id = 0, hits = 100');
    assert.equal(await allowMention('active', client()), true);
});

test('missing clients, malformed quotas and database failures fail closed', async () => {
    await assert.rejects(allowMention('', client()));
    await assert.rejects(allowMention('client', async () => ({ rows: [] })));
    await assert.rejects(allowMention('client', async () => ({ rows: [{ allowed: 'false' }] })));
    await assert.rejects(allowMention('client', async () => { throw new Error('offline'); }));
});
