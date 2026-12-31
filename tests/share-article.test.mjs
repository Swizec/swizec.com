import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import collections from '../content-collections.ts';
import { shareDraft } from '../scripts/share-article.mjs';

async function fixture(t) {
    const root = await mkdtemp(path.join(tmpdir(), 'share-article-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    async function add(slug, published, title, description = '') {
        const dir = path.join(root, 'pages/blog', slug);
        await mkdir(dir, { recursive: true });
        const frontmatter = `title: ${JSON.stringify(title)}\npublished: ${published}\ndescription: ${JSON.stringify(description)}`;
        await writeFile(path.join(dir, 'index.mdx'), `---\n${frontmatter}\n---\nPrivate article body.`);
    }
    return { root, add };
}

test('produces a local draft and an encoded Bluesky composer URL without publishing or writing assets', async t => {
    const { root, add } = await fixture(t);
    await add('older', '2026-01-01', 'Older');
    await add('latest', '2026-02-01', 'A & B #dev', 'C++? Use 100% of it.');
    const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected network request'));
    const { text, compose } = await shareDraft({ root });
    assert.equal(text, 'A & B #dev\n\nC++? Use 100% of it.\n\nhttps://swizec.com/blog/latest');
    const url = new URL(compose);
    assert.equal(url.origin + url.pathname, 'https://bsky.app/intent/compose');
    assert.equal(url.searchParams.get('text'), text);
    assert.equal(fetch.mock.callCount(), 0);
    assert.deepEqual(await readdir(path.join(root, 'pages/blog/latest')), ['index.mdx']);
    const older = await shareDraft({ root, article: 'pages/blog/older/index.mdx' });
    assert.equal(older.text, 'Older\n\nhttps://swizec.com/blog/older');
});

test('long descriptions preserve complete graphemes and the full canonical URL', async t => {
    const { root, add } = await fixture(t);
    for (const [slug, glyph] of [['short', 'é'], ['long', '👨‍👩‍👧‍👦']]) {
        await add(slug, '2026-01-01', 'My title', glyph.repeat(500));
        const { text } = await shareDraft({ root, article: `pages/blog/${slug}/index.mdx` });
        assert.ok(text.startsWith('My title\n\n'));
        assert.ok(text.endsWith(`…\n\nhttps://swizec.com/blog/${slug}`));
        assert.equal(text.split('\n\n')[1].replaceAll(glyph, ''), '…');
        assert.ok([...new Intl.Segmenter('en').segment(text)].length <= 300);
        assert.ok(Buffer.byteLength(text) <= 3000);
    }
    await assert.rejects(shareDraft({ root }), /Several articles share/);
});

test('syndication frontmatter accepts published web URLs and rejects executable or relative links', () => {
    const schema = collections.content[0].schema;
    const page = { title: 'Post', content: 'Article text' };
    assert.equal(schema.parse(page).syndication, undefined);
    const syndication = ['https://bsky.app/profile/swizec.com/post/abc', 'https://x.com/Swizec/status/42'];
    assert.deepEqual(schema.parse({ ...page, syndication }).syndication, syndication);
    for (const invalid of ['javascript:alert(1)', '/relative', 'mailto:hi@swizec.com']) {
        assert.equal(schema.safeParse({ ...page, syndication: [invalid] }).success, false);
    }
});
