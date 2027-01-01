import assert from 'node:assert/strict';
import test from 'node:test';
import { mdxToJs } from 'satteri';
import { satteriStaticFiles } from '../mdx-plugins/satteri-static-files.mjs';
import { rssResponse } from '../lib/rss.ts';

const now = new Date('2026-03-01T12:00:00Z');

function post(path, content = 'Article body', published = '2026-02-01T00:00:00Z') {
    return { title: path, _meta: { path }, content, published };
}

async function feed(pages, options = {}) {
    const response = await rssResponse(pages, { now, ...options });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Content-Type'), 'application/rss+xml; charset=utf-8');
    return response.text();
}

test('main RSS keeps the latest 50 dated pages and the original item IDs', async () => {
    const older = Array.from({ length: 60 }, (_, i) =>
        post(`blog/older-${i}`, 'Older', new Date(Date.UTC(2025, 0, i + 1)).toISOString()));
    const xml = await feed([
        ...older, post('blog/new/index', 'Newest', '2026-03-01T00:00:00Z'),
        post('interviews/guest'), post('blog/future', 'Not yet', '2026-03-02T00:00:00Z'),
        { ...post('draft'), published: undefined },
    ]);
    assert.ok(xml.includes('<title>Swizec Teller</title>'));
    assert.ok(xml.includes('<atom:link href="https://swizec.com/rss.xml" rel="self"'));
    assert.equal(xml.match(/<item>/g).length, 50);
    const ids = [...xml.matchAll(/<guid isPermaLink="false">([^<]+)<\/guid>/g)].map(match => match[1]);
    assert.deepEqual(ids.slice(0, 3), [
        'https://swizec.com/blog/new', 'https://swizec.com/interviews/guest', 'https://swizec.com/blog/older-59',
    ]);
    assert.equal(ids.at(-1), 'https://swizec.com/blog/older-12');
    assert.doesNotMatch(xml, /blog\/future|draft/);
});

test('category RSS uses exact category membership, its own self link and shared item IDs', async () => {
    const category = {
        name: 'Books & Papers', slug: 'books-papers',
        articles: [{ path: '/blog/yes' }, { path: '/blog/not-yet' }, { path: '/blog/yes' }],
    };
    const xml = await feed([
        post('blog/yes/index'), post('blog/no'), post('blog/not-yet', 'Not yet', '2026-03-02T00:00:00Z'),
    ], { category });
    assert.ok(xml.includes('<title>Swizec Teller — Books &amp; Papers</title>'));
    assert.ok(xml.includes('<link>https://swizec.com/categories/books-papers</link>'));
    assert.ok(xml.includes('<atom:link href="https://swizec.com/categories/books-papers/rss.xml" rel="self"'));
    assert.equal(xml.match(/<item>/g).length, 1);
    assert.ok(xml.includes('<guid isPermaLink="false">https://swizec.com/blog/yes</guid>'));
});

test('full RSS content includes prose, lists, headings, copyable code and absolute links', async () => {
    const xml = await feed([post('blog/topic/index', [
        '[name|Friend], first paragraph.', 'Second.', 'Third.', '## Beyond the excerpt',
        '- [On this site](/about)\n- [Other article](../other)\n- [Section](#details)',
        '```js\nif (a < b) send("hi")\n```', 'The end.<br/>\n~Swizec',
        '[sparkjoy|topic]', '*PS: you can read and share this online*',
    ].join('\n\n'))]);
    assert.ok(xml.includes('<content:encoded><![CDATA[<p>First paragraph.</p>'));
    assert.ok(xml.includes('<h2>Beyond the excerpt</h2>'));
    assert.ok(xml.includes('<ul>'));
    assert.ok(xml.includes('href="https://swizec.com/about"'));
    assert.ok(xml.includes('href="https://swizec.com/blog/other"'));
    assert.ok(xml.includes('href="https://swizec.com/blog/topic#details"'));
    assert.ok(xml.includes('<pre><code class="language-js">if (a &#x3C; b) send("hi")'));
    assert.ok(xml.includes('The end.<br/>'));
    assert.doesNotMatch(xml, /Continue reading|sparkjoy|name\||read and share/);
});

test('RSS uses the compiled asset map once per article and leaves remote media alone', async () => {
    let calls = 0;
    const xml = await feed([
        post('blog/one', '![Alt](./img/🎉-photo.png) [Slides][doc]\n\n[doc]: ./slides.pdf'),
        post('blog/two', '![Alt](https://other.example/file.png)![]()![]()'),
    ], {
        async loadAssets(page) {
            assert.equal(page._meta.path, 'blog/one');
            calls++;
            return { './img/🎉-photo.png': '/assets/photo-abc.png', './slides.pdf': '/assets/slides-xyz.pdf' };
        },
    });
    assert.equal(calls, 1);
    assert.ok(xml.includes('src="https://swizec.com/assets/photo-abc.png" alt="Alt"'));
    assert.ok(xml.includes('href="https://swizec.com/assets/slides-xyz.pdf"'));
    assert.ok(xml.includes('src="https://other.example/file.png"'));
    assert.doesNotMatch(xml, /src=""/);
});

test('XML excludes invalid control characters and protects repeated CDATA terminators', async () => {
    const xml = await feed([{
        ...post('blog/irc', '\u0001ACTION\u0001 🎉 ]]> text ]]>'),
        title: 'Title\u0002 ]]> test ]]>',
        description: 'Description\uffff',
    }]);
    assert.ok(xml.includes('<p>ACTION 🎉 ]]&gt; text ]]&gt;</p>'));
    assert.ok(xml.includes('<title><![CDATA[Title ]]&gt; test ]]&gt;]]></title>'));
    assert.ok(xml.includes('<description><![CDATA[Description]]></description>'));
});

test('MDX shares its existing Vite imports with RSS, without exporting a second copy', async () => {
    const { code } = await mdxToJs('![Photo](./photo.svg) ![Again](./photo.svg) [file](./a.pdf)', {
        fileURL: new URL('../pages/blog/example/index.mdx', import.meta.url),
        mdastPlugins: [satteriStaticFiles()],
    });
    assert.equal(code.match(/from "\.\/photo\.svg"/g).length, 1);
    assert.ok(code.includes('import _static1 from "./a.pdf?url";'));
    assert.match(code, /export const rssAssets = \{\s*"\.\/photo\.svg": _static0,\s*"\.\/a\.pdf": _static1/);
});

test('RSS links to embedded media and keeps code examples without exposing scripts or MDX', async () => {
    const xml = await feed([post('blog/topic', [
        'import Embed from "./Embed.jsx"', '{/* Private note */}', '<Embed />',
        '<script>danger()</script>', '<iframe src="https://player.example/123"></iframe>',
        '![Demo](https://youtu.be/abcd)', '![](giphy:dancing_cat)',
        '[Click](javascript:alert)', '```jsx\n<Embed />\n```',
    ].join('\n\n'))]);
    assert.ok(xml.includes('<a href="https://player.example/123">Open embedded media</a>'));
    assert.ok(xml.includes('<a href="https://youtu.be/abcd">Demo</a>'));
    assert.ok(xml.includes('href="https://giphy.com/search/dancing%20cat"'));
    assert.ok(xml.includes('<code class="language-jsx">&#x3C;Embed />'));
    assert.doesNotMatch(xml, /import Embed|Private note|<Embed|<script|<iframe|javascript:|danger\(\)/);
});
