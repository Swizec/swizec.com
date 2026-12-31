import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import matter from 'gray-matter';
import { redirectDestination, redirectKey, siteRedirects } from '../lib/site-redirects.ts';

const file = readFileSync('static/_redirects', 'utf8');

test('legacy paper series and CMS permalinks still lead to published content', () => {
    const redirects = siteRedirects(file, []);
    const series = redirects.get(redirectKey('/blog/category/52-papers-in-52-weeks/'));
    assert.equal(series, '/categories/52papers52weeks');
    const week = matter(readFileSync('pages/blog/week-1-turings-on-computable-numbers/index.mdx', 'utf8'));
    assert.ok(week.data.categories.split(', ').includes(series.split('/').pop()));
    for (const [from, to] of redirects) {
        if (from.startsWith('/index.php/mode=news/') || /\/2\/\d+$/.test(from)) {
            assert.ok(existsSync(`pages${to}/index.mdx`), `${from} → ${to}`);
        }
    }
});

test('both Unicode and escaped aliases match browser requests, with explicit overrides first', () => {
    const redirects = siteRedirects('/override /manual\n/🥕 /carrot', [
        { _meta: { path: 'blog/post/index' }, redirect_from: ['override', '/blog/%e2%86%92/'] },
    ]);
    assert.equal(redirects.get(redirectKey('/blog/%E2%86%92')), '/blog/post');
    assert.equal(redirects.get(redirectKey('/blog/→/')), '/blog/post');
    assert.equal(redirects.get(redirectKey('/%F0%9F%A5%95/')), '/carrot');
    assert.equal(redirects.get('/override'), '/manual');
    assert.equal(redirectKey('/bad%/'), '/bad%');
    assert.equal(redirectKey('/%2520'), '/%20');
});

test('redirects retain query strings and use the explicitly configured destination', () => {
    const source = new URL('https://preview.example/blog/old?x=1&x=2&v=0');
    const resolve = (target) => redirectDestination(source, siteRedirects('/blog/old ' + target, [])).href;
    assert.equal(resolve('/blog/new?v=3'), 'https://preview.example/blog/new?v=3&x=1&x=2');
    assert.equal(resolve('https://other.example/book'), 'https://other.example/book?x=1&x=2&v=0');
});

test('only known WordPress post IDs redirect and the obsolete p parameter is consumed', () => {
    const redirects = siteRedirects('', [{ _meta: { path: 'blog/post/index' }, redirect_from: ['/blog/?p=42'] }]);
    const resolve = (path) => redirectDestination(new URL(path, 'https://swizec.com'), redirects)?.href;
    assert.equal(resolve('/blog/?ref=old&p=42'), 'https://swizec.com/blog/post?ref=old');
    assert.equal(resolve('/blog?p=42'), 'https://swizec.com/blog/post');
    for (const path of ['/blog', '/blog?year=2020', '/blog/?p=43', '/blog/?p=x', '/about?p=42']) {
        assert.equal(resolve(path), undefined);
    }
});
