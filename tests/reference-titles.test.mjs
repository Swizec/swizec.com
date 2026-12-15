import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createReferencePdf } from './helpers/reference-pdf.mjs';
import {
    createReferenceTitleResolver,
    extractSourceTitle,
    resolveLocalReferenceTitles,
} from '../lib/reference-titles.ts';

const reference = (href, number = 1) => ({ number, href, title: 'Authored link text' });

test('internal sources use canonical titles, including relative URLs and legacy redirects', () => {
    const pages = [
        { title: 'Source article', _meta: { path: 'blog/source/index' }, redirect_from: ['/old-source/'] },
        { title: 'About Swizec', _meta: { path: 'about' } },
    ];
    const references = [
        reference('../source/?utm_source=test#heading'),
        reference('http://www.swizec.com/old-source/'),
        reference('/about/'),
        reference('https://external.example/about'),
        reference('/missing'),
    ];
    const resolved = resolveLocalReferenceTitles(references, '/blog/current/', pages);
    assert.deepEqual(resolved.map(({ title }) => title), [
        'Source article', 'Source article', 'About Swizec', 'Authored link text', 'Authored link text',
    ]);
    assert.equal(resolved[0].href, '../source/?utm_source=test#heading');
    assert.equal(references[0].title, 'Authored link text');
});

test('source titles prefer Open Graph, decode entities, and ignore scripts and body markup', () => {
    assert.equal(extractSourceTitle(`
        <head><title>Browser title</title>
        <script>const example = '<meta property="og:title" content="Wrong">';</script>
        <!-- <meta property="og:title" content="Also wrong"> -->
        <META content='Caf&eacute; &amp; &#x1F642; &ldquo;research&rdquo;' PROPERTY="og:title">
        </head><body><meta property="og:title" content="Wrong body"></body>
    `), 'Café & 🙂 “research”');
    assert.equal(extractSourceTitle('<title>  Good\n browser &amp; source  </title>'), 'Good browser & source');
    assert.equal(extractSourceTitle('<title>Just a moment...</title>'), undefined);
    assert.equal(extractSourceTitle('<title>Access denied | Example</title>'), undefined);
    assert.equal(extractSourceTitle('<body><title>Body only</title></body>'), undefined);
});

// A public IP literal keeps these tests offline while still running the
// library's real URL checks. Only the final HTTP transport is stubbed.
const origin = 'https://93.184.215.14';
async function titleFrom(fetch, path = '/article', options = {}) {
    const resolve = createReferenceTitleResolver({ fetch, ...options });
    const [source] = await resolve([reference(origin + path)], '/blog/test/');
    return source.title;
}

test('blocked destinations never reach the transport and retain authored titles', async () => {
    const calls = [];
    const resolve = createReferenceTitleResolver({
        fetch: async (url) => { calls.push(url); return new Response('unexpected'); },
    });
    const refs = [
        '127.0.0.1', '0.0.0.0', '10.1.2.3', '172.16.0.1', '172.31.255.255',
        '192.168.0.1', '169.254.169.254', '100.100.100.200', '224.0.0.1',
        '192.0.2.1', '198.51.100.10', '203.0.113.1', '198.18.0.1',
        '[::1]', '[::ffff:127.0.0.1]', '[fc00::1]', 'localhost', 'no-such-host.invalid',
    ].map(host => reference(`https://${host}/`));
    assert.deepEqual(await resolve(refs, '/blog/test/'), refs);
    assert.deepEqual(calls, []);
});

test('each redirect must pass the source URL policy and guarded address checks', async () => {
    for (const location of ['https://127.0.0.1/', origin + ':8080/', 'https://user@93.184.215.14/']) {
        const calls = [];
        const title = await titleFrom(async (url) => {
            calls.push(url);
            return Response.redirect(location);
        });
        assert.equal(title, 'Authored link text');
        assert.deepEqual(calls, [origin + '/article']);
    }
    let attempts = 0;
    const title = await titleFrom(async () => {
        attempts++;
        return new Response(null, { status: 302, headers: { location: '/next' } });
    });
    assert.equal(attempts, 4);
    assert.equal(title, 'Authored link text');
});

test('remote enrichment coalesces URLs across fragments and requests, preserves fallback, and skips local links', async () => {
    const fetched = [];
    const resolve = createReferenceTitleResolver({
        loadTitle: async (url) => {
            fetched.push(url.href);
            return url.pathname === '/missing' ? undefined : 'Title from the source';
        },
    });
    const refs = [
        reference('https://example.com/source#first', 1),
        reference('https://example.com/source#second', 2),
        reference('https://example.com/missing', 3),
        reference('mailto:me@example.com', 4),
        reference('/about', 5),
        reference('https://name:password@example.com/private', 6),
        reference('https://example.com:8080/private', 7),
    ];
    const [a, b] = await Promise.all([resolve(refs, '/blog/test/'), resolve(refs, '/blog/test/')]);
    assert.deepEqual(a, b);
    assert.deepEqual(fetched, ['https://example.com/source', 'https://example.com/missing']);
    assert.equal(a[0].title, 'Title from the source');
    assert.equal(a[0].href, 'https://example.com/source#first');
    assert.equal(a[1].title, 'Title from the source');
    for (const value of a.slice(2)) assert.equal(value.title, 'Authored link text');
    await resolve(refs, '/blog/test/');
    assert.equal(fetched.length, 2, 'successful and failed metadata should both be cached');
});

test('local PDF sources are enriched while ordinary local pages still avoid network requests', async () => {
    const fetched = [];
    const resolve = createReferenceTitleResolver({
        loadTitle: async (url) => { fetched.push(url.href); return 'PDF document title'; },
    });
    const resolved = await resolve([
        reference('/pdfs/paper.pdf#page=2'),
        reference('https://swizec.com/pdfs/another.PDF?download=1', 2),
        reference('/about', 3),
    ], '/blog/test/');
    assert.deepEqual(fetched, ['https://swizec.com/pdfs/paper.pdf', 'https://swizec.com/pdfs/another.PDF?download=1']);
    assert.equal(resolved[0].title, 'PDF document title');
    assert.equal(resolved[0].href, '/pdfs/paper.pdf#page=2');
    assert.equal(resolved[2].title, 'Authored link text');
});

// Leave the stream open so the test can verify the reader cancels it.
function openResponse(headers, chunks = [], status = 200) {
    let cancelled = false;
    const body = new ReadableStream({
        start(controller) { for (const chunk of chunks) controller.enqueue(chunk); },
        cancel() { cancelled = true; },
    });
    return { response: new Response(body, { headers, status }), cancelled: () => cancelled };
}

test('HTML reads stop at the head or byte cap and handle split UTF-8 characters', async () => {
    const html = Buffer.from('<head><title>Café</title></head>');
    const split = html.indexOf('é') + 1;
    const page = openResponse({ 'content-type': 'text/html', 'content-length': '1000000' },
        [html.subarray(0, split), html.subarray(split)]);
    assert.equal(await titleFrom(async () => page.response), 'Café');
    assert.ok(page.cancelled());

    const long = openResponse({ 'content-type': 'application/xhtml+xml' },
        [Buffer.from(' '.repeat(256 * 1024) + '<title>Too late</title>')]);
    assert.equal(await titleFrom(async () => long.response), 'Authored link text');
    assert.ok(long.cancelled());
});

test('non-documents, failed requests and oversized PDF downloads stop immediately', async () => {
    for (const source of [
        openResponse({ 'content-type': 'image/png' }),
        openResponse({ 'content-type': 'application/pdf' }, [], 404),
        openResponse({ 'content-type': 'application/pdf', 'content-length': String(5 * 1024 * 1024) }),
        openResponse({ 'content-type': 'application/pdf' }, [Buffer.alloc(4 * 1024 * 1024), Buffer.alloc(1)]),
    ]) {
        assert.equal(await titleFrom(async () => source.response), 'Authored link text');
        assert.ok(source.cancelled());
    }
});

test('a stalled PDF stream receives the deadline signal after headers arrive', async () => {
    let requestSignal;
    const title = await titleFrom(async (_url, { signal }) => {
        requestSignal = signal;
        return new Response(new ReadableStream({
            async start(controller) {
                controller.enqueue(Buffer.from('%PDF-1.7'));
                await delay(1000, undefined, { signal });
                controller.close();
            },
        }), { headers: { 'content-type': 'application/pdf' } });
    }, '/paper.pdf', { pdfTimeoutMs: 30 });
    assert.equal(title, 'Authored link text');
    assert.equal(requestSignal.aborted, true);
});

test('PDF titles use the MIME type or the final binary download path after redirects', async () => {
    const pdf = createReferencePdf({ title: 'The original paper title' });
    const response = type => new Response(pdf, { headers: { 'content-type': type } });
    assert.equal(await titleFrom(async () => response('application/pdf')), 'The original paper title');
    const redirect = openResponse({ location: '/paper.PDF?download=1' }, [], 302);
    const title = await titleFrom(async url => url === origin + '/article'
        ? redirect.response : response('application/octet-stream'));
    assert.equal(title, 'The original paper title');
    assert.ok(redirect.cancelled());
});

test('remote metadata has a global concurrency bound and a deadline, leaving slow sources readable', async () => {
    let active = 0;
    let peak = 0;
    const resolve = createReferenceTitleResolver({
        timeoutMs: 25,
        budgetMs: 45,
        loadTitle: async (_url, signal) => {
            active++;
            peak = Math.max(peak, active);
            await new Promise((done) => {
                const timer = setTimeout(done, 100);
                signal.addEventListener('abort', () => { clearTimeout(timer); done(); }, { once: true });
            });
            active--;
            return undefined;
        },
    });
    const refs = Array.from({ length: 20 }, (_, i) => reference(`https://example.com/source-${i}`, i + 1));
    const started = Date.now();
    const [a, b] = await Promise.all([resolve(refs, '/blog/test/'), resolve(refs, '/blog/another/')]);
    assert.ok(peak <= 4, `saw ${peak} concurrent requests`);
    assert.ok(Date.now() - started < 200, 'slow sources should not hold rendering indefinitely');
    assert.deepEqual(a, refs);
    assert.deepEqual(b, refs);
});

test('PDFs have additional download time while sharing the article deadline', async () => {
    const resolve = createReferenceTitleResolver({
        timeoutMs: 10,
        pdfTimeoutMs: 100,
        budgetMs: 80,
        loadTitle: () => delay(30, 'Document title'),
    });
    const [html, pdf] = await resolve([
        reference('https://example.com/page'),
        reference('https://example.com/paper.pdf'),
    ], '/blog/test/');
    assert.equal(html.title, 'Authored link text');
    assert.equal(pdf.title, 'Document title');

    const deadline = createReferenceTitleResolver({
        pdfTimeoutMs: 100,
        budgetMs: 10,
        loadTitle: () => delay(30, 'Too late'),
    });
    const [expired] = await deadline([reference('https://example.com/paper.pdf')], '/blog/test/');
    assert.equal(expired.title, 'Authored link text');
});
