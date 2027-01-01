import assert from 'node:assert/strict';
import test from 'node:test';
import { linkedinExport, linkedinShares } from '../scripts/linkedin-shares.mjs';

const article = 'https://swizec.com/blog/example';
const id = 'urn:li:share:7400000000000000001';
const feed = 'https://www.linkedin.com/feed/update/';
const time = Date.parse('2026-03-01T22:30:00Z');
const config = { accessToken: 'test-token', personUrn: 'urn:li:person:ab_C-d', version: '202611' };
const post = {
    author: config.personUrn, id, visibility: 'PUBLIC', lifecycleState: 'PUBLISHED',
    publishedAt: time, createdAt: time - 1000, content: { article: { source: article } },
};

test('reads a single page from the member posts API and keeps original public posts', async () => {
    const invalid = [
        { author: 'urn:li:person:other' }, { visibility: 'CONNECTIONS' }, { visibility: null },
        { lifecycleState: 'DRAFT' }, { reshareContext: { parent: id } }, { id: id + '/extra' },
        { content: { article: { thumbnail: article } } }, { publishedAt: 'bad' },
    ];
    const other = 'urn:li:ugcPost:7400000000000000002';
    const calls = [];
    const result = await linkedinShares({ ...config, fetchImpl: async (href, options) => {
        calls.push({ url: new URL(href), ...options });
        return Response.json({ paging: { links: [{ rel: 'next', href: 'https://elsewhere.test' }] }, elements: [
            { ...post, commentary: 'See (' + article + '), also ' + article + '-2.' },
            { ...post, id: other, publishedAt: undefined, content: {}, commentary: article },
            ...invalid.map(change => ({ ...post, ...change })),
        ] });
    } });
    assert.equal(calls.length, 1);
    const [{ url, headers, signal, redirect }] = calls;
    assert.equal(url.origin + url.pathname, 'https://api.linkedin.com/rest/posts');
    assert.deepEqual(Object.fromEntries(url.searchParams), {
        q: 'author', author: config.personUrn, count: '100', sortBy: 'CREATED',
    });
    assert.equal(headers.Authorization, 'Bearer ' + config.accessToken);
    assert.equal(headers['Linkedin-Version'], config.version);
    assert.equal(redirect, 'error');
    assert.ok(signal instanceof AbortSignal);
    assert.deepEqual(result, [
        { time, url: feed + id, links: [article, article + '-2'] },
        { time: time - 1000, url: feed + other, links: [article] },
    ]);
});

test('keeps secrets and post contents out of errors and checks settings before fetching', async () => {
    const sync = (fetchImpl, overrides) => linkedinShares({ ...config, fetchImpl, ...overrides });
    for (const invalid of [{ personUrn: 'urn:li:organization:123' }, { version: '202613' }, { accessToken: '' }]) {
        await assert.rejects(sync(assert.fail, invalid), /configuration/);
    }
    await assert.rejects(sync(async () => { throw new Error(config.accessToken); }), /^Error: LinkedIn posts request failed$/);
    await assert.rejects(sync(async () => new Response('private')), /^Error: LinkedIn posts request failed$/);
    await assert.rejects(sync(async () => new Response('private', { status: 403 })), /^Error: LinkedIn returned HTTP 403$/);
});

test('imports quoted multi-line Shares.csv exports, strips tracking, and preserves post identifiers', () => {
    const pretty = 'https://www.linkedin.com/posts/author_test-activity-7400000000000000002-abCD';
    const csv = [
        '\uFEFFDate,ShareLink,ShareCommentary,SharedURL,MediaURL,Visibility',
        '2026-03-01 22:30:00,' + feed + encodeURIComponent(id) + '/?trk=abc,"Blog,\r\n' + article + '.",,' + article + '-thumb,PUBLIC',
        '2026-03-01T22:30:00Z,' + pretty + '/?utm_source=feed#,,' + article + ',,Anyone',
    ].join('\r\n');
    assert.deepEqual(linkedinExport(csv), [
        { time, url: feed + id, links: [article] },
        { time, url: pretty, links: [article] },
    ]);
});

test('rejects ambiguous visibility, invalid permalinks and malformed exports without disclosing rows', () => {
    const header = 'Date,Share Link,Shared Url';
    const row = '2026-03-01,' + feed + id + ',' + article;
    assert.deepEqual(linkedinExport(header + '\n' + row), []);
    assert.deepEqual(linkedinExport(header + ',Visibility\n' + row + ',Public'), [
        { time: Date.parse('2026-03-01'), url: feed + id, links: [article] },
    ]);
    const rejected = [
        row.replace('2026-03-01', '2026-02-31') + ',PUBLIC',
        ...['', 'CONNECTIONS', 'MEMBER_NETWORK'].map(v => row + ',' + v),
        ...['http://linkedin.com/feed/update/', 'https://x@www.linkedin.com/feed/update/',
            'https://www.linkedin.com.evil.test/feed/update/', feed + '%zz', feed + 'urn:li:group:']
            .map(base => row.replace(feed, base) + ',PUBLIC'),
    ];
    assert.deepEqual(linkedinExport([header + ',Visibility', ...rejected].join('\n')), []);
    assert.throws(() => linkedinExport(header + '\n"private'), /^Error: Could not parse LinkedIn Shares.csv$/);
});
