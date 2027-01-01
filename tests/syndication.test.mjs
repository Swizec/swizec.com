import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { syncSyndication } from '../scripts/sync-syndication.mjs';

const did = 'did:plc:n4a3xmmqu4adsids6osixlxk';
const article = 'https://swizec.com/blog/example';
const profile = 'https://bsky.app/profile/swizec.com/post/';
const facet = uri => ({ features: [{ $type: 'app.bsky.richtext.facet#link', uri }] });

test('the checked-in index links existing essays to distinct Bluesky posts', async () => {
    const index = JSON.parse(await readFile(new URL('../pages/blog/syndication.json', import.meta.url), 'utf8'));
    const seen = new Set();
    for (const [articlePath, links] of Object.entries(index)) {
        assert.match(articlePath, /^\/blog\/[a-z0-9][a-z0-9_-]*$/);
        const directory = new URL('../pages' + articlePath + '/', import.meta.url);
        assert.ok((await readdir(directory)).some(name => /^index\.mdx?$/.test(name)), articlePath);
        assert.ok(links.length);
        for (const url of links) {
            assert.ok(url.startsWith(profile) && /^[a-z0-9]+$/.test(url.slice(profile.length)), url);
            assert.ok(!seen.has(url), url);
            seen.add(url);
        }
    }
});

function row(key, overrides = {}) {
    return { post: {
        author: { did },
        uri: `at://${did}/app.bsky.feed.post/${key}`,
        record: {
            $type: 'app.bsky.feed.post',
            text: 'My essay swizec.com/blog/exam...',
            createdAt: '2026-03-01T22:30:00Z',
            facets: [facet(article)],
            ...overrides,
        },
    } };
}

async function fixture(t) {
    const root = await mkdtemp(path.join(tmpdir(), 'syndication-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const dir = path.join(root, 'pages/blog');
    const file = path.join(dir, 'syndication.json');
    for (const [slug, date] of [['example', '2026-03-01'], ['draft', null], ['future', '2026-03-09']]) {
        await mkdir(path.join(dir, slug), { recursive: true });
        await writeFile(path.join(dir, slug, 'index.mdx'), date ? `---\npublished: ${date}\n---\n` : 'Draft');
    }
    await writeFile(file, '{}\n');
    const sync = (fetchImpl, pages) => syncSyndication({ root, pages, fetchImpl, now: Date.parse('2026-03-08') });
    return { sync, read: async () => JSON.parse(await readFile(file, 'utf8')) };
}

test('matches full facet and card URLs, keeps separate shares, and retains older results across runs', async t => {
    const { sync, read } = await fixture(t);
    const response = async href => {
        const url = new URL(href);
        assert.equal(url.origin, 'https://public.api.bsky.app');
        assert.equal(url.searchParams.get('actor'), did);
        if (url.searchParams.get('cursor') === 'older') {
            return Response.json({ feed: [
                row('a', { facets: [facet('http://www.swizec.com/blog/example/?utm_source=test#part')] }),
            ] });
        }
        return Response.json({ cursor: 'older', feed: [
            row('b', { embed: { external: { uri: article } } }),
            row('c', { facets: [], embed: { external: { uri: article } }, createdAt: '2026-03-03T23:59:00Z' }),
        ] });
    };
    assert.equal(await sync(response, 2), 3);
    assert.equal(await sync(response), 0);
    assert.deepEqual(await read(), { '/blog/example': ['a', 'b', 'c'].map(key => profile + key) });
});

test('ignores reposts, replies, mismatched identities, ambiguous links and unrelated or unpublished articles', async t => {
    const { sync, read } = await fixture(t);
    const otherAuthor = row('other');
    otherAuthor.post.author.did = 'did:plc:other';
    const badRecord = row('bad');
    badRecord.post.uri = 'at://did:plc:other/app.bsky.feed.post/bad';
    const feed = [
        otherAuthor, badRecord, row('bad/key'), { ...row('repost'), reason: {} }, row('reply', { reply: {} }),
        row('roundup', { facets: [facet(article), facet(article + '-2')] }),
        row('reference', { createdAt: '2026-03-04T00:00:00Z' }),
        row('early', { createdAt: '2026-02-28T15:00:00Z' }),
        row('quote', { facets: [], embed: { record: { external: { uri: article } } } }),
        ...['https://swizec.com.example/blog/example', 'https://elsewhere.test@swizec.com/blog/example',
            article + '/extra', article + '/%2e%2e', 'https://swizec.com/blog/draft',
            'https://swizec.com/blog/future', 'https://swizec.com/blog/missing'].map((uri, i) =>
            row(String(i), { facets: [facet(uri)] })),
    ];
    assert.equal(await sync(async () => Response.json({ feed })), 0);
    assert.deepEqual(await read(), {});
});

test('bounds pagination and keeps the last good index when a later page fails', async t => {
    const { sync, read } = await fixture(t);
    await sync(async () => Response.json({ feed: [row('saved')] }));
    await assert.rejects(sync(async href => new URL(href).searchParams.has('cursor')
        ? new Response(null, { status: 429 })
        : Response.json({ feed: [row('new')], cursor: 'more' }), 2), /HTTP 429/);
    assert.deepEqual(await read(), { '/blog/example': [profile + 'saved'] });
    await assert.rejects(sync(undefined, 21), /--pages/);
});
