import assert from 'node:assert/strict';
import test from 'node:test';
import { extractArticleReferences } from '../lib/extract-article-references.mjs';
import { indexLaterCitations, laterPosts } from '../lib/later-citations.ts';

function article(path, year, ...hrefs) {
    return {
        _meta: { path },
        title: path,
        published: year ? `${year}-01-01T00:00:00.000Z` : undefined,
        articleReferences: hrefs.map(href => ({ href })),
    };
}

test('build-time extraction uses article citations without evaluating MDX', async () => {
    const source = [
        'export const value = failIfEvaluated()',
        'Read [a post](../older/) and [the same one](/blog/older/).',
        'See <a href="/blog/other">this one</a>.',
        '[![Cover](/photo.png)](/blog/cover)',
        'https://twitter.com/Swizec/status/1436391521494966273',
        '<Widget><a href="/blog/widget">ignore</a></Widget>',
        '```md\n[sample](/blog/sample)\n```',
        '_PS: you can [read and share this online](https://swizec.com/blog/source)_',
    ].join('\n\n');
    assert.deepEqual(await extractArticleReferences(source, 'pages/blog/source/index.mdx'), [
        { number: 1, title: 'a post', href: '../older/' },
        { number: 2, title: 'this one', href: '/blog/other' },
    ]);
    assert.deepEqual(await extractArticleReferences(source, 'pages/other.mdx'), []);
});

test('only newer published blog posts count, once per source and target, newest first', () => {
    const index = indexLaterCitations([
        article('blog/old/index', 2010, '/blog/old', '/blog/new'),
        article('blog/new', 2015, '../old/', 'http://www.swizec.com/blog/old#info', '/blog/old/?utm=a'),
        article('blog/newest', 2020, '/blog/old', '/blog/new'),
        article('blog/same', 2010, '/blog/old'),
        article('blog/draft', null, '/blog/old'),
        article('about', 2020, '/blog/old'),
    ]);
    assert.equal(index.size, 2);
    assert.deepEqual(index.get('/blog/old').map(row => row.path), ['/blog/newest', '/blog/new']);
    assert.deepEqual(index.get('/blog/new').map(row => row.path), ['/blog/newest']);
});

test('the proxy and citation index agree on legacy aliases, escaped paths, and overrides', () => {
    const older = article('blog/old', 2010);
    older.redirect_from = ['/old-🥕/1234', '/blog/?p=1', '/overridden'];
    const redirects = [
        '/first /second',
        '/second /blog/old/',
        '/overridden https://elsewhere.test/blog/old',
        '/loop-a /loop-b',
        '/loop-b /loop-a',
    ].join('\n');
    const index = indexLaterCitations([
        older,
        article('blog/first', 2011, '/first/'),
        article('blog/second', 2012, '/old-%F0%9F%A5%95/1234?test=1'),
        article('blog/third', 2012, '/blog/?p=1'),
        article('blog/excluded', 2013, '/overridden', '/loop-a', '/blog', 'https://elsewhere.test/blog/old',
            'ftp://swizec.com/blog/old', 'https://swizec.com:4000/blog/old', 'https://[bad-url'),
    ], redirects);
    assert.deepEqual(index.get('/blog/old').map(row => row.path), ['/blog/second', '/blog/third', '/blog/first']);
});

test('visible citations skip future posts and collapse WordPress copies with the same title and date', () => {
    const original = article('blog/new', 2020, '/blog/old');
    const copy = { ...original, _meta: { path: 'blog/new-2' } };
    const index = indexLaterCitations([
        article('blog/old', 2010), copy, original, article('blog/future', 2030, '/blog/old'),
    ]);
    const now = new Date('2025-01-01');
    assert.deepEqual(laterPosts(index, '/blog/old/', now).map(row => row.path), ['/blog/new']);
    assert.deepEqual(laterPosts(index, '/blog/new', now), []);
});
