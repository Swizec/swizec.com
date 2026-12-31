import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { audit, dailyBatch, linksIn, probe, resolveLink } from '../scripts/check-links.mjs';
import { siteRedirects } from '../lib/site-redirects.ts';

test('MDX references include static JSX and images but ignore examples and expressions', () => {
    const source = [
        '[See][read] ![photo](./pic.jpg) [jump](#intro)',
        '<SmartLink href="/about">About</SmartLink>',
        '<a href={dynamic}>Skip</a> `[example](/ignore)`',
        '[read]: /article',
        '~~~md\n[demo](/skip)\n~~~',
    ].join('\n\n');
    assert.deepEqual(linksIn(source), [
        { href: '/article', line: 1 }, { href: './pic.jpg', line: 1 }, { href: '/about', line: 3 },
    ]);
});

test('local redirects follow category aliases, WordPress IDs, and loops', () => {
    const rules = siteRedirects('/a /b\n/b /a\n/categories/front-end /categories/frontend', [
        { _meta: { path: 'blog/post/index' }, redirect_from: ['/blog/?p=34'] },
    ]);
    const resolve = href => resolveLink(new URL(href, 'https://swizec.com'), rules);
    assert.deepEqual(resolve('/blog?p=34&ref=email'), { key: '/blog/post' });
    assert.deepEqual(resolve('/categories/Front%20End/'), { key: '/categories/frontend' });
    assert.equal(resolve('/a').problem, 'redirect loop');
    assert.ok(resolve('https://user:pass@example.org').problem);
    assert.ok(resolve('https://example.org/a?signature=secret').skip);
    assert.equal(resolve('https://example.org/a#text').external, 'https://example.org/a');
});

test('offline audit checks the checkout and scopes legacy exceptions to source and destination', t => {
    const cwd = process.cwd();
    const root = mkdtempSync(path.join(tmpdir(), 'site-links-'));
    t.after(() => {
        process.chdir(cwd);
        rmSync(root, { recursive: true, force: true });
    });
    process.chdir(root);
    for (const dir of ['app', 'pages/blog/post', 'static/pdfs']) mkdirSync(dir, { recursive: true });
    writeFileSync('static/_redirects', '/old /collections/js\n');
    writeFileSync('vercel.json', JSON.stringify({ redirects: [{ source: '/collections/js', destination: '/categories/js' }] }));
    writeFileSync('static/pdfs/paper.pdf', '');
    writeFileSync('pages/blog/post/pic one.jpg', '');
    writeFileSync('pages/blog/post/index.mdx', [
        '---', 'title: Post', 'published: 2020-01-01', 'categories: JS', '---',
        '[old](/old/) ![pic](./pic%20one.jpg) [paper](/pdfs/paper.pdf) [lost](/gone)',
        '[a](https://example.org/x#a) [b](https://example.org/x#b)',
    ].join('\n'));
    writeFileSync('pages/about.mdx', '[lost](/gone) ![pic](/missing.jpg)');
    const { problems, external } = audit({ '/gone': ['pages/blog/post/index.mdx'] });
    assert.deepEqual(problems.map(p => [p.source, p.target, p.known]), [
        ['pages/about.mdx:1', '/gone', false],
        ['pages/about.mdx:1', '/missing.jpg', false],
        ['pages/blog/post/index.mdx:6', '/gone', true],
    ]);
    assert.deepEqual([...external.keys()], ['https://example.org/x']);
});

test('daily batches cover all links before starting over, including a partial batch', () => {
    const links = new Map(['a', 'b', 'c'].map(key => [key, []]));
    assert.deepEqual(dailyBatch(links, 2, 0), ['a', 'b']);
    assert.deepEqual(dailyBatch(links, 2, 86_400_000), ['c']);
    assert.deepEqual(dailyBatch(links, 2, 2 * 86_400_000), ['a', 'b']);
    for (const n of [0, -1, 0.5, 501, NaN]) assert.throws(() => dailyBatch(links, n), /limit/);
});

test('external checks distinguish missing pages from inconclusive failures and honor throttling', async () => {
    // Use real guarded-fetch policy and stub just its HTTP transport.
    const host = 'https://93.184.215.14';
    const links = new Map([200, 404, 410, 403, 429, 500].map(status => [host + '/' + status, ['post.mdx:2']]));
    const delays = [];
    const result = await probe(links, {
        wait: ms => delays.push(ms),
        fetch: async url => new Response(null, { status: Number(new URL(url).pathname.slice(1)) }),
    });
    assert.equal(result.checked, 5);
    assert.equal(result.skipped, 1);
    assert.deepEqual(delays, [1000, 1000, 1000, 1000]);
    assert.deepEqual(result.findings.map(p => [p.status, p.problem]), [
        [404, 'missing'], [410, 'missing'], [403, 'inconclusive'], [429, 'inconclusive'],
    ]);
});

test('private IPs are blocked on the initial request and after a redirect', async () => {
    const links = new Map([['https://127.0.0.1/', []], ['https://93.184.215.14/', []]]);
    const calls = [];
    const result = await probe(links, {
        wait: () => {},
        fetch: async url => {
            calls.push(url);
            return Response.redirect('https://127.0.0.1/');
        },
    });
    assert.deepEqual(calls, ['https://93.184.215.14/']);
    assert.deepEqual(result.findings.map(p => p.problem), ['inconclusive', 'inconclusive']);
});
