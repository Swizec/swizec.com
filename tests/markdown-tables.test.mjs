import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import * as runtime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import { evaluate } from 'satteri';
import config from '../timber.config.ts';
import { rssMarkdown } from '../lib/rss-markdown.mjs';

async function render(source) {
  const { default: Content } = await evaluate(source, {
    ...runtime,
    features: config.mdx.features,
  });
  return renderToStaticMarkup(runtime.jsx(Content, {}));
}

test('renders the hillclimbing article as a table with aligned numbers and bold results', async () => {
  const source = await readFile(new URL('../pages/blog/hillclimbing-your-prompts/index.mdx', import.meta.url), 'utf8');
  const html = await render(source);
  const table = html.match(/<table>[\s\S]*?<\/table>/)?.[0];
  assert.ok(table, 'the article must contain a table, not a paragraph of pipe characters');
  assert.equal((table.match(/<tr>/g) ?? []).length, 5);
  assert.match(table, /<th>Metric<\/th>/);
  assert.match(table, /<th style="text-align:right">Before<\/th>/);
  assert.match(table, /<th style="text-align:right">Now<\/th>/);
  for (const result of ['70.6%', '47.3%', '56.7%', '64.3%']) {
    assert.ok(table.includes(`<td style="text-align:right"><strong>${result}</strong></td>`));
  }
});

test('keeps inline formatting and escaped pipes inside table cells', async () => {
  const html = await render('| Metric | Result |\n| :--- | ---: |\n| [Docs](https://example.com) \\| `value` | **70.6%** |');
  assert.match(html, /<td style="text-align:left"><a href="https:\/\/example.com">Docs<\/a> \| <code>value<\/code><\/td>/);
  assert.match(html, /<td style="text-align:right"><strong>70.6%<\/strong><\/td>/);
});

test('leaves pipe syntax in code and non-table prose alone', async () => {
  const html = await render('before | after\n\n`a | b`\n\n```md\n| A | B |\n| --- | --- |\n```');
  assert.doesNotMatch(html, /<table>/);
  assert.match(html, /<p>before \| after<\/p>/);
  assert.match(html, /<code>a \| b<\/code>/);
  assert.match(html, /<pre><code class="language-md">\| A \| B \|/);
});

test('RSS renders tables with the same formatting and alignment as article pages', async () => {
  const source = await readFile(new URL('../pages/blog/hillclimbing-your-prompts/index.mdx', import.meta.url), 'utf8');
  const html = String(await rssMarkdown.process(source.replace(/^---[\s\S]*?---\s*/, '')));
  const table = html.match(/<table>[\s\S]*?<\/table>/)?.[0];
  assert.ok(table);
  assert.equal((table.match(/<tr>/g) ?? []).length, 5);
  assert.match(table, /<th align="right">Before<\/th>/);
  for (const result of ['70.6%', '47.3%', '56.7%', '64.3%']) {
    assert.ok(table.includes(`<td align="right"><strong>${result}</strong></td>`));
  }
});
