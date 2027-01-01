import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { htmlToHast } from 'satteri';
import { renderNewsletter, SCREENSHOT_ENDPOINT } from '../scripts/newsletter/render.mjs';

const articleUrl = 'https://swizec.com/blog/test-article/';
const render = (markdown, options = {}) => renderNewsletter({ markdown, articleUrl, ...options });

function inspectImages(html) {
  const images = [];
  const links = [];
  function visit(node, ancestors = []) {
    if (node.tagName === 'a') {
      assert.equal(ancestors.length, 0, 'image links must not nest anchors');
      links.push(node.properties.href);
      ancestors = [...ancestors, node.properties.href];
    }
    if (node.tagName === 'img') {
      images.push({ ...node.properties, href: ancestors.at(-1) });
    }
    node.children?.forEach((child) => visit(child, ancestors));
  }
  visit(htmlToHast(html, { fragment: true }));
  assert.doesNotMatch(html, /data-newsletter-href|dataNewsletterHref/, 'temporary link metadata must not reach Kit');
  return { images, links };
}

test('newsletter renders Markdown, GFM tables, and absolute links', async () => {
  const html = await render('# Hello\n\nA **bold** [link](/blog/other/) with `inline code`.\n\n| A | B |\n| - | - |\n| 1 | 2 |');
  assert.match(html, /<h1>Hello<\/h1>/);
  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /href="https:\/\/swizec.com\/blog\/other\/"/);
  assert.match(html, /<code>inline code<\/code>/);
  assert.match(html, /<table>/);
  assert.match(html, /<td>2<\/td>/);
});

test('newsletter personalization and SparkJoy are executable Liquid and HTML', async () => {
  const html = await render('[name|Friend], hello!\n\n[sparkjoy|test-article]\n\nPS: you can [read and share this online](/blog/test-article/).');
  assert.match(html, /\{% if subscriber.first_name != blank %\}/);
  assert.match(html, /\{% else %\}Friend\{% endif %\}/);
  assert.match(html, /Did you enjoy this email\?/);
  const { links } = inspectImages(html);
  assert.deepEqual(links, [
    `${articleUrl}?vote=thumbsdown&utm_content=sparkjoy_down&email={{ subscriber.email_address | url_encode }}#feedback`,
    `${articleUrl}?vote=thumbsup&utm_content=sparkjoy_up&email={{ subscriber.email_address | url_encode }}#feedback`,
    articleUrl,
  ]);
  assert.doesNotMatch(html, /\[sparkjoy\||&lt;(?:div|span|a)|&quot;\{%/);
  assert.match(html, /PS: you can/);
});

test('newsletter leaves personalization examples in code unchanged', async () => {
  const html = await render('`[name|Friend] [sparkjoy|test-article]`\n\n<code>[name|Friend] [sparkjoy|test-article]</code>');
  assert.equal(html.match(/\[name\|Friend\]/g).length, 2);
  assert.doesNotMatch(html, /subscriber\.first_name|Did you enjoy/);
});

test('local images, references, raw HTML images and file links use staged asset URLs', async () => {
  const assets = [];
  const resolveAsset = async (url) => {
    assets.push(url);
    return `https://swizec.com/blog/test-article/${url.replace(/^\.\//, '')}`;
  };
  const html = await render('![An image](./img/photo.png)\n\n![Referenced][image]\n\n[image]: ./img/another.png\n\n<a href="./guide.pdf">Guide</a>\n\n<img src="./img/raw.png" alt="Raw" />\n\n[Download](./slides.pdf)', { resolveAsset });
  assert.deepEqual(assets, ['./img/photo.png', './img/another.png', './guide.pdf', './img/raw.png', './slides.pdf']);
  assert.match(html, /src="https:\/\/swizec.com\/blog\/test-article\/img\/photo.png"/);
  assert.match(html, /alt="An image"/);
  assert.match(html, /max-width:100%/);
  assert.doesNotMatch(html, /(?:src|href)="\.\//);
});

test('ordinary Markdown, reference, and raw HTML images link to the article', async () => {
  const html = await render('![Markdown](./img/markdown.png)\n\n![Reference][photo]\n\n[photo]: ./img/reference.png\n\n<img src="./img/raw.png" alt="Raw" />\n\n<figure><img src="https://images.example/external.png" alt="External" /></figure>');
  const { images, links } = inspectImages(html);
  assert.deepEqual(images.map(({ alt, href }) => ({ alt, href })), [
    { alt: 'Markdown', href: articleUrl },
    { alt: 'Reference', href: articleUrl },
    { alt: 'Raw', href: articleUrl },
    { alt: 'External', href: articleUrl },
  ]);
  assert.deepEqual(links, [articleUrl, articleUrl, articleUrl, articleUrl]);
  assert.equal(images[0].src, `${articleUrl}img/markdown.png`);
  assert.equal(images[3].src, 'https://images.example/external.png');
});

test('authored Markdown, reference, and raw ancestor links keep their image destinations', async () => {
  const destination = 'https://example.com/original?from=article&view=full';
  const escaped = destination.replaceAll('&', '&amp;');
  for (const markdown of [
    `[![Photo](./img/photo.png)](${destination})`,
    `[![Photo][photo]][destination]\n\n[photo]: ./img/photo.png\n[destination]: ${destination}`,
    `<a href="${escaped}"><img src="./img/photo.png" alt="Photo" /></a>`,
    `<a href="${escaped}"><strong><img src="./img/photo.png" alt="Photo" /></strong></a>`,
    `<a href="${escaped}">![Photo](./img/photo.png)</a>`,
    `<a href="${escaped}">\n\n![Photo](./img/photo.png)\n\n</a>`,
  ]) {
    const { images, links } = inspectImages(await render(markdown));
    assert.equal(images.length, 1, markdown);
    assert.equal(images[0].href, destination, markdown);
    assert.deepEqual(links, [destination], 'an authored image link must not gain an empty or nested anchor');
  }
});

test('a raw HTML anchor spanning Markdown paragraphs does not affect later unlinked images', async () => {
  const destination = 'https://example.com/original';
  const html = await render(`<a href="${destination}">\n\n![Inside](./img/inside.png)\n\n</a>\n\n![Outside](./img/outside.png)`);
  const { images, links } = inspectImages(html);
  assert.deepEqual(images.map(({ alt, href }) => ({ alt, href })), [
    { alt: 'Inside', href: destination },
    { alt: 'Outside', href: articleUrl },
  ]);
  assert.deepEqual(links, [destination, articleUrl]);
});

test('explicitly linked YouTube, Twitter, and Bluesky images preserve the authored link without nesting', async () => {
  const destination = 'https://example.com/watch-or-read';
  for (const source of ['https://youtu.be/abc123?t=12', 'https://x.com/swizec/status/123', 'https://bsky.app/profile/swizec.com/post/abc']) {
    for (const markdown of [`[![Embedded post](${source})](${destination})`, `<a href="${destination}">\n\n![Embedded post](${source})\n\n</a>`]) {
      const html = await render(markdown, {
        fetchImpl: async () => ({ ok: true, json: async () => ({ status: 'success', url: 'https://screenshots.example/post.png' }) }),
      });
      const { images, links } = inspectImages(html);
      assert.equal(images.length, 1);
      assert.equal(images[0].href, destination, markdown);
      assert.deepEqual(links, [destination], 'source links must not replace or nest inside authored links');
    }
  }
});

test('unlinked YouTube, Twitter, and Bluesky embed variants link to their original source', async () => {
  for (const source of ['https://youtu.be/abc123?t=12', 'https://x.com/swizec/status/123?s=20', 'https://bsky.app/profile/swizec.com/post/abc']) {
    for (const markdown of [source, `![](${source})`, `<${source}>`, `[${source}](${source})`]) {
      const html = await render(markdown, {
        fetchImpl: async () => ({ ok: true, json: async () => ({ status: 'success', url: 'https://screenshots.example/post.png' }) }),
      });
      const { images, links } = inspectImages(html);
      assert.equal(images.length, 1, markdown);
      assert.equal(images[0].href, source, markdown);
      assert.deepEqual(links, [source]);
    }
  }
});

test('Giphy images preserve their existing source destination and title', async () => {
  const html = await render('![](giphy:celebrate)', {
    giphyApiKey: 'test-key',
    fetchImpl: async () => ({ ok: true, json: async () => ({ data: [{ id: 'celebrate', title: 'Celebration', images: { downsized: { url: 'https://media.giphy.com/celebrate.gif' } } }] }) }),
  });
  const image = inspectImages(html).images[0];
  assert.equal(image.href, 'https://giphy.com/gifs/celebrate');
  assert.equal(image.alt, 'Celebration');
});

test('YouTube embeds use the same real thumbnail as the blog without calling the screenshot service', async () => {
  for (const url of ['https://youtu.be/abc123?t=12', 'https://www.youtube.com/watch?v=abc123', 'https://youtube.com/shorts/abc123']) {
    const html = await render(url, { fetchImpl: () => { throw new Error('No screenshot should be requested'); } });
    assert.match(html, /src="https:\/\/i.ytimg.com\/vi\/abc123\/hqdefault.jpg"/);
    assert.match(html, /Watch on YouTube/);
    assert.doesNotMatch(html, /<iframe|execute-api/);
  }
});

test('named social links stay links; bare posts and image embeds resolve screenshot JSON', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(new URL(url));
    return { ok: true, json: async () => ({ status: 'success', url: 'https://screenshots.example/post.png' }) };
  };
  const html = await render('[Read this](https://x.com/swizec/status/123)\n\nhttps://x.com/swizec/status/123?s=20\n\n![](https://bsky.app/profile/swizec.com/post/abc)\n\nhttps://twitter.com/swizec/status/123', { fetchImpl });
  assert.equal(calls.length, 2, 'Repeated posts reuse the same capture');
  assert.equal(calls[0].origin + calls[0].pathname, SCREENSHOT_ENDPOINT);
  assert.equal(calls[0].searchParams.get('url'), 'https://twitter.com/swizec/status/123');
  assert.equal(calls[1].searchParams.get('url'), 'https://bsky.app/profile/swizec.com/post/abc');
  assert.match(html, /<a href="https:\/\/x.com\/swizec\/status\/123">Read this<\/a>/);
  assert.equal(html.match(/src="https:\/\/screenshots.example\/post.png"/g).length, 3);
  assert.doesNotMatch(html, /src="https:\/\/mskj/);
});

test('a failed social screenshot stops draft rendering instead of embedding JSON or a broken image', async () => {
  const markdown = 'https://bsky.app/profile/swizec.com/post/abc';
  await assert.rejects(render(markdown, { fetchImpl: async () => ({ ok: false, status: 502 }) }), /Screenshot service failed \(502\)/);
  await assert.rejects(render(markdown, { fetchImpl: async () => ({ ok: true, json: async () => ({ status: 'error' }) }) }), /returned no image/);
});

test('Bluesky falls back to a blog-hosted post image only when its screenshot fails', async () => {
  const source = 'https://bsky.app/profile/swizec.com/post/abc';
  const fallbackCalls = [];
  const renderBluesky = async (input) => {
    fallbackCalls.push(input);
    return { src: 'https://swizec.com/blog/example/img/newsletter/bluesky.png', width: 600, height: 220 };
  };
  const html = await render(`${source}\n\n${source}`, {
    fetchImpl: async () => ({ ok: false, status: 500 }),
    renderBluesky,
  });
  assert.deepEqual(fallbackCalls, [{ url: source }]);
  assert.equal(html.match(/src="https:\/\/swizec.com\/blog\/example\/img\/newsletter\/bluesky.png"/g).length, 2);
  assert.match(html, /width="600" height="220"/);
  assert.ok(html.includes(`href="${source}"`));

  const screenshot = await render(source, {
    fetchImpl: async () => ({ ok: true, json: async () => ({ status: 'success', url: 'https://screenshots.example/blue.png' }) }),
    renderBluesky: () => { throw new Error('A successful screenshot needs no fallback'); },
  });
  assert.match(screenshot, /src="https:\/\/screenshots.example\/blue.png"/);
});

test('Twitter screenshot errors never invoke the Bluesky renderer', async () => {
  await assert.rejects(render('https://twitter.com/swizec/status/123', {
    fetchImpl: async () => ({ ok: false, status: 500 }),
    renderBluesky: () => { throw new Error('Unexpected Bluesky call'); },
  }), /Screenshot service failed \(500\)/);
});

test('fenced code uses generated images, scaled for email, with literal code as alt text', async () => {
  const calls = [];
  const html = await render('```tsx title="demo"\nconst example = "<hello>";\n```', {
    renderCode: async (input) => {
      calls.push(input);
      return { src: 'https://swizec.com/blog/test-article/img/newsletter/code.png', width: 1200, height: 400 };
    },
  });
  assert.deepEqual(calls, [{ code: 'const example = "<hello>";', lang: 'tsx', meta: 'title="demo"' }]);
  assert.match(html, /width="600" height="200"/);
  assert.equal(inspectImages(html).images[0].alt, 'const example = "<hello>";');
  assert.match(html, /href="https:\/\/swizec.com\/blog\/test-article\/"/);
  assert.doesNotMatch(html, /<pre>/);
});

test('missing code renderer is an actionable error', async () => {
  await assert.rejects(render('```js\nhello();\n```'), /Takumi image renderer/);
});

test('raw HTML code blocks decode entities and use the same image renderer as fenced code', async () => {
  const calls = [];
  const html = await render('<div>Before<pre><code class="highlight language-js">const text = &quot;&lt;hello&gt;&quot;;\n// &#x1F44D; &amp; &copy;</code></pre>After</div>\n\n<pre class="language-python">print(&quot;hello&quot;)</pre>', {
    renderCode: async (input) => {
      calls.push(input);
      return { src: 'https://swizec.com/code.png', width: 600, height: 100 };
    },
  });
  assert.deepEqual(calls, [
    { code: 'const text = "<hello>";\n// 👍 & ©', lang: 'js', meta: '' },
    { code: 'print("hello")', lang: 'python', meta: '' },
  ]);
  assert.match(html, /<div>Before<a href=/);
  assert.match(html, /<\/a>After<\/div>/);
  assert.doesNotMatch(html, /<pre|<code/);
});

test('raw inline code stays inline without requesting an image', async () => {
  const html = await render('Use <code class="language-js">&lt;Widget /&gt;</code> here.', {
    renderCode: () => { throw new Error('Inline code must stay inline'); },
  });
  const paragraph = htmlToHast(html, { fragment: true }).children[0];
  const code = paragraph.children.find((node) => node.tagName === 'code');
  assert.deepEqual(code.properties.className, ['language-js']);
  assert.equal(code.children[0].value, '<Widget />');
  assert.equal(inspectImages(html).images.length, 0);
});

test('an authored link around raw HTML code is preserved when code becomes an image', async () => {
  const destination = 'https://example.com/source';
  const html = await render(`<div><a href="${destination}"><pre><code class="language-js">hello();</code></pre></a></div>`, {
    renderCode: async () => ({ src: 'https://swizec.com/blog/test-article/img/newsletter/code.png' }),
  });
  const { images, links } = inspectImages(html);
  assert.equal(images.length, 1);
  assert.equal(images[0].href, destination);
  assert.deepEqual(links, [destination]);
});

test('MDX comments disappear outside code even with Markdown formatting and paragraph breaks', async () => {
  const html = await render('Before {/* an *emphasized* note */} after.\n\n{/* a longer\n\ncomment with [a link](https://example.com) */}\n\nEnd.');
  assert.equal(html, '<p>Before  after.</p>\n<p>End.</p>');
});

test('MDX comment examples survive inside inline, fenced, and HTML code', async () => {
  const calls = [];
  const comment = '{/* keep *this* */}';
  const html = await render('`' + comment + '`\n\n```jsx\n' + comment + '\n```\n\n<code>' + comment + '</code>\n\n<pre><code class="language-jsx">' + comment + '</code></pre>\n\n\\{/* escaped comment */}', {
    renderCode: async (input) => {
      calls.push(input.code);
      return { src: 'https://swizec.com/code.png' };
    },
  });
  assert.deepEqual(calls, [comment, comment]);
  assert.ok(html.includes(`<code>${comment}</code>`));
  assert.match(html, /escaped comment/);
});

test('an existing article keeps personalization and working feedback links', async () => {
  const source = await readFile(new URL('../pages/blog/quick-tips-for-distributed-event-based-systems/index.mdx', import.meta.url), 'utf8');
  const markdown = source.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
  const html = await render(markdown, {
    renderCode: async () => ({ src: 'https://swizec.com/code.png' }),
    fetchImpl: async () => ({ ok: true, json: async () => ({ status: 'success', url: 'https://screenshots.example/post.png' }) }),
    giphyApiKey: '',
  });
  assert.match(html, /subscriber.first_name/);
  assert.match(html, /Did you enjoy this email/);
  assert.doesNotMatch(html, /\[(?:name|sparkjoy)\|/);
});
