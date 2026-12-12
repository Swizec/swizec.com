import assert from 'node:assert/strict';
import test from 'node:test';
import {
    createReferenceTitleResolver,
    extractSourceTitle,
    isPublicSourceAddress,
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

test('private, loopback, multicast, metadata-service, and reserved addresses are rejected', () => {
    for (const address of [
        '127.0.0.1', '0.0.0.0', '10.1.2.3', '172.16.0.1', '172.31.255.255',
        '192.168.0.1', '169.254.169.254', '100.100.100.200', '224.0.0.1',
        '192.0.2.1', '198.51.100.10', '203.0.113.1', '198.18.0.1',
        '::1', '::ffff:127.0.0.1', 'fc00::1', 'not-an-ip',
    ]) assert.equal(isPublicSourceAddress(address), false, address);
    assert.equal(isPublicSourceAddress('93.184.215.14'), true);
    assert.equal(isPublicSourceAddress('172.15.0.1'), true);
    assert.equal(isPublicSourceAddress('172.32.0.1'), true);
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
