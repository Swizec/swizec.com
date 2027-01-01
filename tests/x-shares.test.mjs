import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { xArchive, xShares } from '../scripts/x-shares.mjs';

const user = { id: '32', username: 'swizec', protected: false };
const id = '2090000000000000001';
const article = 'https://swizec.com/blog/example';
const post = {
    id, author_id: user.id, created_at: '2026-03-01T22:30:00Z',
    entities: { urls: [{ url: 'https://t.co/short', expanded_url: article }] },
};
const expected = { time: Date.parse(post.created_at), url: 'https://x.com/Swizec/status/' + id, links: [article] };
const token = 'example-token';

test('one bounded full-archive link search over the previous 30 days, no requests to shortened URLs', async () => {
    const calls = [];
    const now = Date.parse('2026-03-22T13:15:17.456Z');
    const shares = await xShares({ token, now, fetchImpl: async (url, options) => {
        calls.push({ url: new URL(url), options });
        return Response.json({ meta: { next_token: 'more' }, includes: { users: [user] }, data: [
            post, { ...post, id: '42', entities: undefined, note_post: { entities: post.entities } },
            { ...post, author_id: '98' }, { ...post, author_id: undefined }, { ...post, id: 33 }, { ...post, withheld: {} },
            { ...post, referenced_tweets: [{ type: 'replied_to' }] },
            { ...post, referenced_tweets: [{ type: 'retweeted' }] },
        ] });
    } });
    assert.deepEqual(shares, [expected, { ...expected, url: 'https://x.com/Swizec/status/42' }]);
    assert.equal(calls.length, 1);
    const [{ url, options }] = calls;
    assert.equal(url.origin + url.pathname, 'https://api.x.com/2/tweets/search/all');
    assert.equal(url.searchParams.get('start_time'), '2026-02-20T13:15:17Z');
    assert.equal(url.searchParams.get('sort_order'), 'recency');
    assert.equal(options.headers.Authorization, 'Bearer ' + token);
    assert.equal(options.redirect, 'error');
    assert.equal(url.searchParams.get('max_results'), '10');
    assert.equal(url.searchParams.get('query'), 'from:Swizec url:"swizec.com" -is:retweet -is:reply');
    assert.equal(url.searchParams.get('expansions'), 'author_id');
    assert.equal(url.searchParams.get('user.fields'), 'username,protected');
    assert.deepEqual(await xShares({ token, fetchImpl: async () => Response.json({ meta: { result_count: 0 } }) }), []);
});

test('supports older field names on 400 but never retries a quota failure', async () => {
    const calls = [];
    const request = (status) => xShares({ token, fetchImpl: async url => {
        calls.push(url);
        if (url.includes('post.fields')) return new Response(null, { status });
        return Response.json({ includes: { users: [user] },
            data: [{ ...post, entities: undefined, note_tweet: { entities: post.entities } }] });
    } });
    assert.deepEqual(await request(400), [expected]);
    assert.match(calls[1], /tweet.fields/);
    await assert.rejects(request(429), /429/);
    assert.equal(calls.length, 3);
});

test('rejects protected or mismatched authors and keeps tokens out of errors', async () => {
    for (const change of [{ username: 'other' }, { protected: true }, { protected: undefined }]) {
        const calls = [];
        await assert.rejects(xShares({ token, fetchImpl: async url => {
            calls.push(url);
            return Response.json({ includes: { users: [{ ...user, ...change }] }, data: [post] });
        } }), /public/);
        assert.equal(calls.length, 1);
    }
    await assert.rejects(xShares({ token, fetchImpl: async () => { throw new Error(token); } }),
        /^Error: X API request failed$/);
});

test('only parses tweet data belonging to Swizec and never evaluates archive JavaScript', async t => {
    const dir = await mkdtemp(path.join(tmpdir(), 'x-test-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const file = (name, text) => writeFile(path.join(dir, name + '.js'), text);
    const account = name => file('account', 'window.YTD.account.part0 = [{"account":{"username":"' + name + '"}}]');
    await account('Swizec');
    const tweet = { id_str: id, created_at: 'Sun Mar 01 22:30:00 +0000 2026', entities: post.entities };
    await file('tweets', 'window.YTD.tweets.part0 = ' + JSON.stringify([
        { tweet }, { tweet: { ...tweet, in_reply_to_status_id_str: '23' } },
        { tweet: { ...tweet, full_text: 'RT @other: read this' } },
    ]));
    await file('tweets-part1', 'window.YTD.tweets.part1 = ' +
        JSON.stringify([{ tweet: { ...tweet, id_str: '42' } }]) + ';');
    await file('direct-messages', 'not an input');
    const matches = (await xArchive(dir)).sort((a, b) => a.url.localeCompare(b.url));
    assert.deepEqual(matches, [expected, { ...expected, url: 'https://x.com/Swizec/status/42' }]);
    await file('tweets', 'window.YTD.tweets.part0 = []; throw Error("not JSON")');
    await assert.rejects(xArchive(dir), /Invalid X archive/);
    await account('other');
    await assert.rejects(xArchive(dir), /Expected the @Swizec/);
});
