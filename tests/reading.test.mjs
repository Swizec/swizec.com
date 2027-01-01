import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import matter from 'gray-matter';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { extractArticleReferences } from '../lib/extract-article-references.mjs';
import { readingList, readingSelections } from '../lib/reading.ts';
import { readingFeed } from '../lib/reading-feed.ts';

// Check the actual MDX without needing a Vite build or any network requests.
const markdown = unified().use(remarkParse);
function text(node) {
    if (node.type === 'text') return node.value;
    return node.children?.map(text).join(node.type === 'root' ? '\n' : '') ?? '';
}

test('every reading selection has a unique permalink, a real citation and a verbatim excerpt', async () => {
    const ids = new Set();
    const links = new Set();
    const pages = [];
    for (const selection of readingSelections) {
        const { id, href, sourceSlug, quote } = selection;
        assert.match(id, /^[a-z0-9-]+$/);
        assert.ok(!ids.has(id), id);
        ids.add(id);
        const url = new URL(href);
        assert.equal(url.protocol, 'https:');
        assert.ok(!/(^|\.)swizec\.com$/.test(url.hostname));
        assert.ok(!links.has(href), href);
        links.add(href);
        const path = `blog/${sourceSlug}`;
        const file = `pages/${path}/index.mdx`;
        const { data, content } = matter(await readFile(new URL(`../${file}`, import.meta.url), 'utf8'));
        const articleReferences = await extractArticleReferences(content, file);
        assert.ok(articleReferences.some(reference => reference.href === href), `${file} must cite ${href}`);
        assert.ok(text(markdown.parse(content)).includes(quote), `Excerpt missing in ${file}: ${quote}`);
        pages.push({ title: data.title, published: new Date(data.published).toISOString(), _meta: { path }, articleReferences });
    }
    const entries = readingList(pages.reverse(), new Date('9999-12-31'));
    assert.equal(entries.length, readingSelections.length);
    assert.ok(entries.every((entry, i) => !i || entry.published <= entries[i - 1].published));
});

test('missing, unpublished, future and no-longer-cited items stay out of both views', () => {
    const { sourceSlug, href } = readingSelections[0];
    const page = {
        _meta: { path: `blog/${sourceSlug}/index` },
        title: 'Source essay',
        published: '2026-03-01T00:00:00.000Z',
        articleReferences: [{ href }],
    };
    const now = new Date(page.published);
    assert.deepEqual(readingList([], now), []);
    assert.deepEqual(readingList([{ ...page, published: undefined }], now), []);
    assert.deepEqual(readingList([page], new Date('2026-02-28')), []);
    assert.deepEqual(readingList([{ ...page, articleReferences: [] }], now), []);
    assert.equal(readingList([page], now).length, 1);
});

test('reading RSS opens the external item and links back to the bookmark and source essay', async () => {
    const { id, sourceSlug, href, quote } = readingSelections[0];
    const entries = readingList([{
        _meta: { path: `blog/${sourceSlug}` },
        title: 'A & B <example>',
        published: '2026-03-01T00:00:00.000Z',
        articleReferences: [{ href }],
    }], new Date('2026-03-02'));
    const response = readingFeed(entries);
    assert.match(response.headers.get('Content-Type'), /^application\/rss\+xml/);
    const xml = await response.text();
    assert.ok(xml.includes('<atom:link href="https://swizec.com/reading/rss.xml" rel="self"'));
    assert.equal(xml.match(/<item>/g).length, 1);
    assert.ok(xml.includes(`<guid isPermaLink="false">https://swizec.com/reading#${id}</guid>`));
    assert.ok(xml.includes(`<link>${href}</link>`));
    assert.ok(xml.includes('<pubDate>Sun, 01 Mar 2026 00:00:00 GMT</pubDate>'));
    assert.ok(xml.includes(`<blockquote><p>${quote}</p></blockquote>`));
    assert.ok(xml.includes(`href="https://swizec.com/blog/${sourceSlug}">A &amp; B &lt;example&gt;</a>`));
});
