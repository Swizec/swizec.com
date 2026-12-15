import assert from 'node:assert/strict';
import test from 'node:test';
import * as runtime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import { evaluate } from 'satteri';
import { satteriArticleReferences, satteriHeadings } from '../mdx-plugins/index.mjs';
import config from '../timber.config.ts';

async function render(source, { file = 'pages/blog/example/index.mdx', components = {} } = {}) {
  const module = await evaluate(source, {
    ...runtime,
    features: config.mdx.features,
    ...(file ? { fileURL: new URL(`../${file}`, import.meta.url) } : {}),
    hastPlugins: [satteriHeadings(), satteriArticleReferences()],
  });
  return {
    references: module.articleReferences,
    citations: module.articleCitations,
    html: renderToStaticMarkup(runtime.jsx(module.default, { components })),
  };
}

test('article references keep formatted text and the marker inside the original link', async () => {
  const { references, html } = await render('Read [some **bold** `code`](https://example.com "The source title").');
  assert.deepEqual(references, [{ number: 1, href: 'https://example.com', title: 'The source title' }]);
  assert.equal((html.match(/<a /g) ?? []).length, 1);
  assert.match(html, /href="https:\/\/example.com" title="The source title"/);
  assert.match(html, /class="article-reference-link" data-reference-number="1"/);
  assert.match(html, /<span class="article-reference-text">some <strong>bold<\/strong> <code>code<\/code><\/span><sup class="article-reference-marker">\[1\]<\/sup><\/a>/);
});

test('repeated resolved destinations share a number while queries and fragments remain distinct', async () => {
  const { references, citations, html } = await render('[First](../other/) [Same](https://swizec.com/blog/other/) [Section](../other/#detail) [Query](../other/?v=2)');
  assert.deepEqual(citations, [1, 1, 2, 3]);
  assert.deepEqual(references, [
    { number: 1, href: '../other/', title: 'First' },
    { number: 2, href: '../other/#detail', title: 'Section' },
    { number: 3, href: '../other/?v=2', title: 'Query' },
  ]);
  assert.equal((html.match(/data-reference-number="1"/g) ?? []).length, 2);
  assert.match(html, /href="\.\.\/other\/"/);
  assert.match(html, /href="https:\/\/swizec.com\/blog\/other\/"/);
});

test('the MDX anchor component receives every citation in reading order, including explicit JSX', async () => {
  const numbers = [];
  const { citations, html } = await render([
    '<a href="/one/" download>First</a>',
    '[Second](/two/) and <a href="/one/" aria-label="One again">first again</a>.',
  ].join('\n\n'), {
    components: {
      a(props) {
        numbers.push(Number(props['data-reference-number']));
        return runtime.jsx('a', props);
      },
    },
  });
  assert.deepEqual(citations, [1, 2, 1]);
  assert.deepEqual(numbers, citations);
  assert.match(html, /download=""/);
  assert.match(html, /aria-label="One again"/);
});

test('static JSX and Markdown reference links join the same numbering and retain existing attributes', async () => {
  const { references, html } = await render('<a href="/one/" className="existing" target="_blank" rel="noreferrer">First <em>source</em></a>\n\n[Second][source]\n\n[source]: https://example.com/two "Second source"\n\nInline <a href="/three/">third source</a>.');
  assert.deepEqual(references, [
    { number: 1, href: '/one/', title: 'First source' },
    { number: 2, href: 'https://example.com/two', title: 'Second source' },
    { number: 3, href: '/three/', title: 'third source' },
  ]);
  assert.match(html, /class="existing article-reference-link"/);
  assert.match(html, /target="_blank" rel="noreferrer"/);
});

test('headings retain their self-links while explicitly linked headings receive references', async () => {
  const { references, html } = await render('## Heading\n\n## [Source](https://example.com)\n\n[Jump](#heading) [Email](mailto:reader@example.com) [Call](tel:12345)');
  assert.deepEqual(references, [{ number: 1, href: 'https://example.com', title: 'Source' }]);
  assert.match(html, /<h2 id="heading"><a href="#heading">Heading<\/a><\/h2>/);
  assert.match(html, /<h2 id="source"><a href="https:\/\/example.com" class="article-reference-link"/);
  assert.match(html, /<a href="#heading">Jump<\/a>/);
});

test('text links to documents are sources while media and component children are excluded', async () => {
  const { references, html } = await render([
    '[![Picture](/photo.jpg)](https://example.com/image)',
    '[Download](/paper.pdf)',
    '<a href="/photo.jpg">Full image</a>',
    '<Widget><div><a href="https://example.com/widget">Widget link</a></div></Widget>',
    '<blockquote className="twitter-tweet"><a href="https://example.com/tweet">Tweet</a></blockquote>',
    '<a href="https://example.com/cover"><ContentImage /></a>',
    '[Real source](https://example.com/article)',
  ].join('\n\n'), {
    components: {
      Widget: ({ children }) => runtime.jsx('div', { children }),
      ContentImage: () => runtime.jsx('img', { src: '/cover.jpg', alt: 'Cover' }),
    },
  });
  assert.deepEqual(references, [
    { number: 1, href: '/paper.pdf', title: 'Download' },
    { number: 2, href: '/photo.jpg', title: 'Full image' },
    { number: 3, href: 'https://example.com/article', title: 'Real source' },
  ]);
  assert.equal((html.match(/data-reference-number=/g) ?? []).length, 3);
});

test('computed JSX links and spread props keep their original behavior', async () => {
  const { references, citations, html } = await render([
    'export const anchorProps = { href: "/dynamic/", className: "dynamic" }',
    '<a {...anchorProps}>Dynamic</a>',
    '<a href={"/computed/"}>Computed</a>',
    '<a href="/download/" download={true}>Download</a>',
    '[Static](/static/)',
  ].join('\n\n'));
  assert.deepEqual(references, [{ number: 1, href: '/static/', title: 'Static' }]);
  assert.deepEqual(citations, [1]);
  assert.match(html, /<a href="\/dynamic\/" class="dynamic">Dynamic<\/a>/);
  assert.match(html, /<a href="\/computed\/">Computed<\/a>/);
  assert.match(html, /<a href="\/download\/" download="">Download<\/a>/);
});

test('only blog files get reference metadata; numbering resets between articles', async () => {
  for (const file of ['pages/about.mdx', 'pages/collections/example.mdx', undefined]) {
    const result = await render('[Source](https://example.com)', { file: file ?? '' });
    assert.equal(result.references, undefined);
    assert.equal(result.citations, undefined);
    assert.equal(result.html, '<p><a href="https://example.com">Source</a></p>');
  }
  const empty = await render('No links.');
  assert.deepEqual(empty.references, []);
  assert.deepEqual(empty.citations, []);
  const { references, citations } = await render('[Fresh](https://example.com)', { file: 'pages/blog/flat.mdx' });
  assert.deepEqual(references, [{ number: 1, href: 'https://example.com', title: 'Fresh' }]);
  assert.deepEqual(citations, [1]);
});
