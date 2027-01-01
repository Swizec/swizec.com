import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { syncSyndication } from '../scripts/sync-syndication.mjs';
import { syndicationLinks } from '../lib/syndication.ts';

const did = 'did:plc:n4a3xmmqu4adsids6osixlxk';
const article = 'https://swizec.com/blog/example';
const profile = 'https://bsky.app/profile/swizec.com/post/';
const facet = uri => ({ features: [{ $type: 'app.bsky.richtext.facet#link', uri }] });

test('the checked-in index links existing essays to distinct social posts', async () => {
    const index = JSON.parse(await readFile(new URL('../pages/blog/syndication.json', import.meta.url), 'utf8'));
    const seen = new Set();
    for (const [articlePath, links] of Object.entries(index)) {
        assert.match(articlePath, /^\/blog\/[a-z0-9][a-z0-9_-]*$/);
        const directory = new URL('../pages' + articlePath + '/', import.meta.url);
        assert.ok((await readdir(directory)).some(name => /^index\.mdx?$/.test(name)), articlePath);
        assert.ok(links.length);
        for (const url of links) {
            assert.match(url, /^https:\/\/(?:bsky\.app\/profile\/swizec\.com\/post\/[a-z0-9]+|x\.com\/Swizec\/status\/\d+|www\.linkedin\.com\/(?:feed\/update\/urn:li:(?:share|ugcPost|activity):\d+|posts\/[\w-]+))$/);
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
    const sync = (fetchImpl, pages, options) => syncSyndication({ root, pages, fetchImpl, now: Date.parse('2026-03-08'), ...options });
    return { root, sync, read: async () => JSON.parse(await readFile(file, 'utf8')) };
}

test('manual links replace only that network, including the old Twitter host, and [] opts out', () => {
    const manual = 'https://twitter.com/Swizec/status/23';
    const copies = [profile + 'a', 'https://x.com/Swizec/status/24', 'https://www.linkedin.com/feed/update/urn:li:share:45'];
    assert.deepEqual(syndicationLinks(copies), copies);
    assert.deepEqual(syndicationLinks(copies, [manual, manual]), [manual, copies[0], copies[2]]);
    assert.deepEqual(syndicationLinks(copies, []), []);
});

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

test('the next refresh 21 days later picks up delayed X and Bluesky posts exactly once', async t => {
    const { sync, read } = await fixture(t);
    const now = Date.parse('2026-03-22T12:00:00Z');
    const options = { now, env: { SYNDICATION_X_BEARER_TOKEN: 'test' } };
    const x = 'https://x.com/Swizec/status/55';
    const fetchImpl = async href => {
        const url = new URL(href);
        if (url.host === 'public.api.bsky.app') {
            return Response.json({ feed: [row('late', { createdAt: '2026-03-11T09:00:00Z' })] });
        }
        assert.equal(url.pathname, '/2/tweets/search/all');
        assert.equal(url.searchParams.get('start_time'), '2026-02-20T12:00:00Z');
        return Response.json({
            includes: { users: [{ id: '32', username: 'Swizec', protected: false }] },
            data: [{
                id: '55', author_id: '32', created_at: '2026-03-02T13:00:00Z',
                entities: { urls: [{ expanded_url: article }] },
            }],
        });
    };
    assert.equal(await sync(fetchImpl, undefined, options), 2);
    assert.equal(await sync(fetchImpl, undefined, options), 0);
    assert.deepEqual(await read(), { '/blog/example': [profile + 'late', x] });
});

test('a later run keeps shares up to 30 UTC days after publication and skips retrospective references', async t => {
    const { sync, read } = await fixture(t);
    const feed = [
        row('last', { createdAt: '2026-03-31T23:59:59Z' }),
        row('reference', { createdAt: '2026-04-01T00:00:00Z' }),
    ];
    assert.equal(await sync(async () => Response.json({ feed }), 1, { now: Date.parse('2026-04-22') }), 1);
    assert.deepEqual(await read(), { '/blog/example': [profile + 'last'] });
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

test('imports both archives offline, excludes private LinkedIn posts and saves only unique permalinks', async t => {
    const { root, sync, read } = await fixture(t);
    const tweet = {
        id_str: '55', created_at: '2026-03-01T22:30:00Z',
        full_text: 'private draft text', entities: { urls: [{ expanded_url: article }] },
    };
    const linkedinCsv = path.join(root, 'Shares.csv');
    const url = 'https://www.linkedin.com/feed/update/urn:li:share:45';
    await writeFile(path.join(root, 'account.js'), 'window.YTD.account.part0 = [{"account":{"username":"Swizec"}}]');
    await writeFile(path.join(root, 'tweets.js'), 'window.YTD.tweets.part0 = ' + JSON.stringify([{ tweet }]));
    await writeFile(linkedinCsv, [
        'Date,ShareLink,SharedUrl,Visibility',
        `2026-03-01,${url},${article},PUBLIC`,
        `2026-03-01,${url}1,${article},CONNECTIONS`,
        `2026-04-01,${url}2,${article},PUBLIC`,
    ].join('\n'));
    const options = { xDirectory: root, linkedinCsv, env: { SYNDICATION_X_BEARER_TOKEN: 'test' } };
    let requests = 0;
    const offline = () => { requests++; throw new Error('Unexpected request'); };
    assert.equal(await sync(offline, 1, options), 2);
    assert.equal(await sync(offline, 1, options), 0);
    await assert.rejects(sync(offline, 1, { ...options, xDirectory: '' }), /archive path/);
    await assert.rejects(sync(offline, -1, { env: options.env }), /--pages/);
    assert.equal(requests, 0);
    assert.deepEqual(await read(), { '/blog/example': [url, 'https://x.com/Swizec/status/55'] });
});

test('a failed X search leaves healthy providers and earlier discoveries intact', async t => {
    const { sync, read } = await fixture(t);
    const logs = [];
    const calls = [];
    const env = {
        SYNDICATION_X_BEARER_TOKEN: 'x-secret',
        SYNDICATION_LINKEDIN_ACCESS_TOKEN: 'li-secret',
        LINKEDIN_PERSON_URN: 'urn:li:person:123', LINKEDIN_VERSION: '202611',
    };
    const fetchImpl = async (href, options) => {
        const host = new URL(href).host;
        calls.push([host, options.headers?.Authorization]);
        if (host === 'api.x.com') return new Response('private error', { status: 429 });
        if (host === 'api.linkedin.com') return Response.json({ elements: [{
            id: 'urn:li:share:45', author: env.LINKEDIN_PERSON_URN, visibility: 'PUBLIC',
            lifecycleState: 'PUBLISHED', publishedAt: Date.parse('2026-03-02'), commentary: article,
        }] });
        return Response.json({ feed: [row('new')] });
    };
    await sync(async () => Response.json({ feed: [row('old')] }));
    assert.equal(await sync(fetchImpl, 1, { env, log: message => logs.push(message) }), 2);
    assert.deepEqual(calls, [
        ['public.api.bsky.app', undefined], ['api.x.com', 'Bearer x-secret'], ['api.linkedin.com', 'Bearer li-secret'],
    ]);
    assert.deepEqual(logs, ['Syndication source skipped: X returned HTTP 429']);
    assert.deepEqual(await read(), { '/blog/example': [
        profile + 'new', profile + 'old', 'https://www.linkedin.com/feed/update/urn:li:share:45',
    ] });
});
