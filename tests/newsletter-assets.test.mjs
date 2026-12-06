import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ASSET_MANIFEST, copyNewsletterAssets, newsletterAssets } from '../scripts/newsletter/assets.mjs';
import { prepareNewsletter, selectNewsletterArticle } from '../scripts/newsletter/prepare.mjs';

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'newsletter-assets-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  async function put(relative, content) {
    const file = path.join(root, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
    return file;
  }
  async function article(slug, { title = slug, published = '2026-12-05', body = 'Article body.', extra = '' } = {}) {
    return put(`pages/blog/${slug}/index.mdx`, `---\ntitle: ${JSON.stringify(title)}\npublished: ${JSON.stringify(published)}\n${extra}---\n\n${body}\n`);
  }
  return { root, put, article };
}

test('local newsletter assets resolve to encoded deployment URLs and keep query strings and fragments', async (t) => {
  const { root, put, article } = await fixture(t);
  const articleFile = await article('example');
  await put('pages/blog/example/img/photo with space & café.png', 'local photo bytes');
  await put('pages/blog/example/handout.pdf', 'PDF bytes');
  await put('pages/blog/example/img/100%.png', 'literal percent bytes');
  const assets = newsletterAssets(articleFile, { root });
  const expected = 'https://swizec.com/blog/example/img/photo%20with%20space%20%26%20caf%C3%A9.png';
  assert.equal(await assets.resolve('./img/photo%20with%20space%20%26%20caf%C3%A9.png'), expected);
  assert.equal(await assets.resolve('./img/photo%20with%20space%20%26%20caf%C3%A9.png?v=2#crop'), `${expected}?v=2#crop`);
  assert.equal(await assets.resolve('/pages/blog/example/img/photo%20with%20space%20%26%20caf%C3%A9.png'), expected);
  assert.equal(await assets.resolve('/page-assets/blog/example/img/photo%20with%20space%20%26%20caf%C3%A9.png'), expected);
  assert.equal(await assets.resolve('./handout.pdf'), 'https://swizec.com/blog/example/handout.pdf');
  assert.equal(await assets.resolve('./img/100%.png'), 'https://swizec.com/blog/example/img/100%25.png');
  assert.equal(await assets.resolve('../related/index.mdx#section'), 'https://swizec.com/blog/related#section');
  assert.equal(await assets.resolve('#section'), 'https://swizec.com/blog/example/#section');
  assert.equal(await assets.resolve('/wp-content/uploads/example.gif'), 'https://swizec.com/wp-content/uploads/example.gif');
  assert.equal(await assets.resolve('/blog/another-article/'), 'https://swizec.com/blog/another-article/');
  assert.equal(await assets.resolve('https://cdn.example.com/image.png?v=2#crop'), 'https://cdn.example.com/image.png?v=2#crop');
  assert.equal(await assets.resolve('//cdn.example.com/image.png'), 'https://cdn.example.com/image.png');
  await assets.save();
  const manifest = JSON.parse(await readFile(path.join(path.dirname(articleFile), ASSET_MANIFEST), 'utf8'));
  assert.deepEqual(manifest.assets, [
    'blog/example/handout.pdf',
    'blog/example/img/100%.png',
    'blog/example/img/photo with space & café.png',
  ]);
});

test('asset manifests retain older code images and deployment copies preserve every byte', async (t) => {
  const { root, put, article } = await fixture(t);
  const articleFile = await article('example');
  const oldCode = 'blog/example/img/newsletter/code-old.png';
  const gif = 'blog/example/img/animated.gif';
  await put(`pages/${oldCode}`, Buffer.from([137, 80, 78, 71, 0, 255, 41]));
  const gifFile = await put(`pages/${gif}`, Buffer.from('GIF89a\x00\xffanimated frame data', 'latin1'));
  await put(`pages/blog/example/${ASSET_MANIFEST}`, JSON.stringify({ assets: [oldCode] }));
  const assets = newsletterAssets(articleFile, { root });
  await assets.record(gifFile);
  await assets.record(gifFile);
  await assets.save();
  const manifest = JSON.parse(await readFile(path.join(path.dirname(articleFile), ASSET_MANIFEST), 'utf8'));
  assert.deepEqual(manifest.assets, [gif, oldCode]);
  const output = path.join(root, 'deploy/static');
  // A previous copy may already exist at the article asset URL.
  await put(`deploy/static/${gif}`, 'downscaled placeholder');
  assert.equal(await copyNewsletterAssets({ root, output }), 2);
  for (const relative of [gif, oldCode]) {
    assert.deepEqual(await readFile(path.join(output, relative)), await readFile(path.join(root, 'pages', relative)));
  }
});

test('root-relative and absolute blog asset URLs are recorded at their article paths for deployment', async (t) => {
  const { root, put, article } = await fixture(t);
  const articleFile = await article('example');
  await put('pages/blog/example/img/root.png', 'root-relative image');
  await put('pages/blog/example/img/absolute image.png', 'absolute image');
  await put('pages/blog/example/img/protocol.png', 'protocol-relative image');
  const assets = newsletterAssets(articleFile, { root });
  assert.equal(await assets.resolve('/blog/example/img/root.png'), 'https://swizec.com/blog/example/img/root.png');
  assert.equal(await assets.resolve('https://swizec.com/blog/example/img/absolute%20image.png?raw=1#crop'), 'https://swizec.com/blog/example/img/absolute%20image.png?raw=1#crop');
  assert.equal(await assets.resolve('//swizec.com/blog/example/img/protocol.png'), 'https://swizec.com/blog/example/img/protocol.png');
  assert.equal(await assets.resolve('https://swizec.com/wp-content/uploads/legacy.png'), 'https://swizec.com/wp-content/uploads/legacy.png');
  await assets.save();
  const manifest = JSON.parse(await readFile(path.join(path.dirname(articleFile), ASSET_MANIFEST), 'utf8'));
  assert.deepEqual(manifest.assets, [
    'blog/example/img/absolute image.png',
    'blog/example/img/protocol.png',
    'blog/example/img/root.png',
  ]);
  assert.equal(await copyNewsletterAssets({ root }), 3);
  for (const relative of manifest.assets) {
    assert.deepEqual(await readFile(path.join(root, '.vercel/output/static', relative)), await readFile(path.join(root, 'pages', relative)));
  }
});

test('asset resolution rejects traversal, missing files, and directories', async (t) => {
  const { root, article } = await fixture(t);
  const articleFile = await article('example');
  const assets = newsletterAssets(articleFile, { root });
  for (const url of ['../../../secret.png', '/pages/../secret.png', '/page-assets/%2E%2E/secret.png', '/blog/../../secret.png', '/blog/%2E%2E/%2E%2E/secret.png']) {
    await assert.rejects(assets.resolve(url), /inside pages/);
  }
  await assert.rejects(assets.resolve('./missing.png'), { code: 'ENOENT' });
  await assert.rejects(assets.record(path.dirname(articleFile)), /Not an asset file/);
});

test('deployment fails for missing or escaping manifest entries', async (t) => {
  const { root, put, article } = await fixture(t);
  await article('example');
  const manifest = `pages/blog/example/${ASSET_MANIFEST}`;
  await put(manifest, JSON.stringify({ assets: ['../secret.png'] }));
  await assert.rejects(copyNewsletterAssets({ root }), /inside pages/);
  await put(manifest, JSON.stringify({ assets: ['blog/example/missing.png'] }));
  await assert.rejects(copyNewsletterAssets({ root }), { code: 'ENOENT' });
});

test('article selection uses the newest date, supports explicit overrides, and rejects an ambiguous latest date', async (t) => {
  const { root, article } = await fixture(t);
  const older = await article('older', { published: '2026-12-01' });
  const newest = await article('newest', { published: '2026-12-05', title: 'New & improved publishing' });
  await article('undated', { published: 'not a date' });
  assert.equal((await selectNewsletterArticle({ root })).file, newest);
  const selected = await selectNewsletterArticle({ root, article: path.relative(root, older) });
  assert.equal(selected.file, older);
  assert.equal(selected.articleUrl, 'https://swizec.com/blog/older/');
  await article('same-day', { published: '2026-12-05' });
  await assert.rejects(selectNewsletterArticle({ root }), /Several articles.*--article/);
  assert.equal((await selectNewsletterArticle({ root, article: newest })).data.title, 'New & improved publishing');
  await assert.rejects(selectNewsletterArticle({ root, article: 'README.md' }), /Choose a pages\/blog/);
});

test('article selection reports when no dated article exists', async (t) => {
  const { root, article } = await fixture(t);
  await article('undated', { published: 'not a date' });
  await assert.rejects(selectNewsletterArticle({ root }), /No dated blog article/);
});

test('prepareNewsletter renders a complete draft and deploys all local and generated images without network access', async (t) => {
  const { root, put, article } = await fixture(t);
  const body = `[name|Friend], this is **ready**.\n\n![Local image](./img/local%20image.png)\n\n[Download](./handout.pdf)\n\nhttps://www.youtube.com/watch?v=dQw4w9WgXcQ\n\nhttps://twitter.com/Swizec/status/123456789\n\nhttps://bsky.app/profile/swizec.com/post/3lbf123456\n\n\`\`\`js\nconst answer = 42;\n\`\`\`\n\n[sparkjoy|example]`;
  const articleFile = await article('example', {
    title: 'Publish & send: a draft',
    body,
    extra: 'description: Preview text for the draft\n',
  });
  const imageFile = await put('pages/blog/example/img/local image.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
  await put('pages/blog/example/handout.pdf', 'sample PDF');
  const captures = [];
  const fetchImpl = async (url) => {
    captures.push(String(url));
    return new Response(JSON.stringify({ status: 'success', url: `https://screenshots.example.com/post-${captures.length}.png` }), { headers: { 'Content-Type': 'application/json' } });
  };
  const draft = await prepareNewsletter({ root, fetchImpl });
  assert.equal(draft.subject, 'Publish & send: a draft');
  assert.equal(draft.previewText, 'Preview text for the draft');
  assert.equal(draft.articleUrl, 'https://swizec.com/blog/example/');
  assert.equal(await readFile(draft.preview, 'utf8'), draft.html);
  assert.match(draft.html, /<strong>ready<\/strong>/);
  assert.match(draft.html, /https:\/\/swizec\.com\/blog\/example\/img\/local%20image\.png/);
  assert.match(draft.html, /https:\/\/swizec\.com\/blog\/example\/handout\.pdf/);
  assert.doesNotMatch(draft.html, /https:\/\/swizec\.com\/page-assets\//);
  assert.match(draft.html, /https:\/\/i\.ytimg\.com\/vi\/dQw4w9WgXcQ\/hqdefault\.jpg/);
  assert.match(draft.html, /vote=thumbsup/);
  assert.match(draft.html, /subscriber\.email_address/);
  assert.match(draft.html, /https:\/\/screenshots\.example\.com\/post-1\.png/);
  assert.match(draft.html, /https:\/\/screenshots\.example\.com\/post-2\.png/);
  assert.equal(captures.length, 2, 'only social posts need the injected screenshot service');
  assert.ok(captures.every((url) => new URL(url).hostname.endsWith('.execute-api.us-east-1.amazonaws.com')));
  assert.doesNotMatch(draft.html, /\[sparkjoy\||<pre|<iframe/);

  const manifestFile = path.join(path.dirname(articleFile), ASSET_MANIFEST);
  const firstManifest = JSON.parse(await readFile(manifestFile, 'utf8'));
  const oldCode = firstManifest.assets.find((asset) => /\/newsletter\/code-.*\.png$/.test(asset));
  assert.ok(oldCode, 'generated code is recorded for deployment');
  const codePng = await readFile(path.join(root, 'pages', oldCode));
  assert.equal(codePng.toString('hex', 0, 8), '89504e470d0a1a0a');
  assert.equal(codePng.readUInt32BE(16), 1200, 'code images have 2x resolution');

  // A subsequent article edit must not break the already-created email.
  await article('example', { body: body.replace('const answer = 42;', 'const answer = 43;') });
  await prepareNewsletter({ root, fetchImpl });
  const secondManifest = JSON.parse(await readFile(manifestFile, 'utf8'));
  assert.ok(secondManifest.assets.includes(oldCode));
  assert.equal(secondManifest.assets.filter((asset) => /\/newsletter\/code-/.test(asset)).length, 2);
  const output = path.join(root, '.vercel/output/static');
  assert.equal(await copyNewsletterAssets({ root }), secondManifest.assets.length);
  for (const relative of secondManifest.assets) {
    assert.deepEqual(await readFile(path.join(output, relative)), await readFile(path.join(root, 'pages', relative)));
  }
  assert.deepEqual(await readFile(path.join(output, 'blog/example/img/local image.png')), await readFile(imageFile));
});

test('a failed Bluesky screenshot produces a blog-hosted post image included in deployment', async (t) => {
  const { root, article } = await fixture(t);
  const source = 'https://bsky.app/profile/example.bsky.social/post/abc123';
  const articleFile = await article('bluesky-fallback', { body: `${source}\n\n${source}` });
  const requests = [];
  const fetchImpl = async (input) => {
    const url = new URL(String(input));
    requests.push(url);
    if (url.hostname.endsWith('.execute-api.us-east-1.amazonaws.com')) {
      assert.equal(url.searchParams.get('url'), source);
      return new Response(JSON.stringify({ status: 'error' }), { status: 500 });
    }
    assert.equal(url.href.split('?')[0], 'https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread');
    assert.equal(url.searchParams.get('uri'), 'at://example.bsky.social/app.bsky.feed.post/abc123');
    return new Response(JSON.stringify({
      thread: {
        post: {
          uri: 'at://did:plc:example/app.bsky.feed.post/abc123',
          author: { did: 'did:plc:example', handle: 'example.bsky.social', displayName: 'Example Writer' },
          record: { text: 'Keep the post readable when screenshots are unavailable.', createdAt: '2026-12-01T12:00:00Z' },
        },
      },
    }), { headers: { 'Content-Type': 'application/json' } });
  };
  const draft = await prepareNewsletter({ root, fetchImpl });
  assert.equal(requests.length, 2, 'repeated posts share one screenshot attempt and one API/render fallback');
  const manifest = JSON.parse(await readFile(path.join(path.dirname(articleFile), ASSET_MANIFEST), 'utf8'));
  assert.equal(manifest.assets.length, 1);
  const [relative] = manifest.assets;
  assert.match(relative, /^blog\/bluesky-fallback\/img\/newsletter\/bluesky-[a-f\d]+\.png$/);
  const publicUrl = `https://swizec.com/${relative}`;
  assert.equal(draft.html.split(`src="${publicUrl}"`).length - 1, 2);
  assert.ok(draft.html.includes(`href="${source}"`));
  const png = await readFile(path.join(root, 'pages', relative));
  assert.equal(png.toString('hex', 0, 8), '89504e470d0a1a0a');
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(await copyNewsletterAssets({ root }), 1);
  const deployed = path.join(root, '.vercel/output/static', relative);
  assert.deepEqual(await readFile(deployed), png);
});
