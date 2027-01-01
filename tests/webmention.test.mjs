import assert from 'node:assert/strict';
import test from 'node:test';
import { articleTargets, receiveMention, verifyMention } from '../lib/webmention.ts';

const source = 'https://93.184.215.14/essay';
const target = 'https://swizec.com/blog/older';
const canonical = articleTargets([
    { _meta: { path: 'blog/older/index' }, published: '2006-04-21', redirect_from: ['/old', '/blog/?p=42'] },
    { _meta: { path: 'blog/unpublished' }, published: '2999-01-01' },
    { _meta: { path: 'about' }, published: '2000-01-01' },
], '/legacy /old\n/offsite https://example.com');
const page = html => new Response(html, { headers: { 'Content-Type': 'text/html; charset=UTF-8' } });

function request(from = source, to = target) {
    return new Request('https://swizec.com/webmention', {
        method: 'POST', body: new URLSearchParams({ source: from, target: to }),
    });
}

async function submit(req, response, overrides = {}) {
    const calls = [], writes = [], jobs = [];
    const result = await receiveMention(req, {
        canonical, allow: async () => true,
        waitUntil: promise => jobs.push(promise),
        fetch: async url => { calls.push(String(url)); return response; },
        record: async (...args) => { writes.push(args); },
        ...overrides,
    });
    await Promise.all(jobs);
    return { status: result.status, calls, writes, jobs: jobs.length };
}

test('a newly notified link to an old alias is verified and counted under its canonical article', async () => {
    const req = request(source + '#section', 'http://www.swizec.com/blog/?p=42&via=blog');
    const doc = page('<base href="https://swizec.com/blog/"><a href="older/?a=1&amp;b=2#hello">Read</a>');
    assert.deepEqual(await submit(req, doc), {
        status: 202, calls: [source], writes: [[source, target, true]], jobs: 1,
    });
    assert.equal(canonical(new URL('https://swizec.com/legacy')), target);
});

test('wrong host, invalid inputs, non-articles, drafts, self-links and nonstandard ports never trigger fetches', async () => {
    for (const [from, to] of [
        [source, 'https://swizec.com.example/blog/older'], [source, target + '-missing'],
        [source, 'https://swizec.com/blog/unpublished'], [source, 'https://swizec.com/about'],
        [source, 'https://swizec.com/offsite'], [target, target], [target + '/', target],
        ['file:///tmp/bad', target], ['https://user@example.com', target], ['https://example.com:81/', target],
        [source, 'bogus'], ['', ''],
    ]) {
        assert.deepEqual(await submit(request(from, to)), { status: 400, calls: [], writes: [], jobs: 0 });
    }
});

test('the receiver bounds streamed form data, rejects ambiguous submissions and fails closed on quota errors', async () => {
    const req = body => new Request(target, { method: 'POST', body });
    assert.equal((await submit(req('text'))).status, 415);
    assert.equal((await submit(req(new URLSearchParams({ source: 'a'.repeat(17000), target })))).status, 413);
    const duplicate = new URLSearchParams({ source, target });
    duplicate.append('target', target);
    assert.equal((await submit(req(duplicate))).status, 400);
    for (const [allow, status] of [[async () => false, 429], [async () => { throw Error('DB down'); }, 503]]) {
        assert.deepEqual(await submit(request(), null, { allow }), { status, calls: [], writes: [], jobs: 0 });
    }
});

test('a removed link or 410 retracts the pair. Failure and unsupported formats preserve an earlier mention', async () => {
    const fake = page(`<!--<a href="${target}">--><script>"${target}"</script><p>${target}</p>`);
    for (const response of [fake, new Response(null, { status: 410 })]) {
        assert.deepEqual((await submit(request(), response)).writes, [[source, target, false]]);
    }
    for (const response of [new Response(null, { status: 503 }), new Response(target), Response.redirect(target)]) {
        assert.deepEqual((await submit(request(), response)).writes, []);
    }
});

test('public-address policy follows redirects, and oversized pages cannot retract a previous mention', async () => {
    let calls = 0;
    async function redirect() { calls++; return Response.redirect('http://127.0.0.1/'); }
    const check = (url, fetch) => verifyMention(new URL(url), target, canonical, fetch);
    await assert.rejects(check('http://127.0.0.1/', redirect));
    assert.equal(calls, 0);
    await assert.rejects(check(source, redirect));
    assert.equal(calls, 1);
    await assert.rejects(check(source, async () => page('x'.repeat(512 * 1024 + 1))));
    assert.equal(await check(source, async () => Response.redirect(source)), undefined);
});
