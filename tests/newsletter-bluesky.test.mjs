import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import { blueskyCardHtml, renderBlueskyImage } from '../scripts/newsletter/bluesky-image.mjs';

const post = {
  author: { handle: 'author.bsky.social', displayName: 'A Reader' },
  record: { text: 'A complete post, including <code> & quotes.', createdAt: '2026-12-05T12:00:00Z' },
};
const photo = { $type: 'app.bsky.embed.images#view', images: [{ fullsize: 'https://cdn.bsky.app/photo.jpg', alt: 'The whole photograph' }] };
const quote = {
  $type: 'app.bsky.embed.record#view',
  record: {
    $type: 'app.bsky.embed.record#viewRecord',
    author: { handle: 'quoted.bsky.social', displayName: 'Quoted Author' },
    value: { text: 'The quoted post matters too.', createdAt: '2026-12-04T11:00:00Z' },
    embeds: [{ $type: 'app.bsky.embed.external#view', external: { uri: 'https://example.com/article', title: 'Article title', description: 'Full link-card description' } }],
  },
};

test('Bluesky card retains escaped text, author attribution, photographs, and quotes with link cards', () => {
  const html = blueskyCardHtml({ ...post, embed: { $type: 'app.bsky.embed.recordWithMedia#view', media: photo, record: quote } });
  for (const value of ['A Reader', '@author.bsky.social', '&lt;code&gt; &amp; quotes.', 'https://cdn.bsky.app/photo.jpg', 'The whole photograph', 'Quoted Author', '@quoted.bsky.social', 'The quoted post matters too.', 'Article title', 'Full link-card description', 'https://example.com/article', '2026-12-05 12:00:00 UTC']) {
    assert.ok(html.includes(value), `missing ${value}`);
  }
  assert.doesNotMatch(html, /<script|<iframe/);
});

test('Bluesky videos use their actual thumbnail and explain that clicking plays the video', () => {
  const html = blueskyCardHtml({ ...post, embed: { $type: 'app.bsky.embed.video#view', thumbnail: 'https://video.bsky.app/thumbnail.jpg', alt: 'A useful demo' } });
  assert.match(html, /https:\/\/video.bsky.app\/thumbnail.jpg/);
  assert.match(html, /Video · click the post to watch · A useful demo/);
});

test('unsupported and unavailable embed content fails rather than disappearing from the screenshot', () => {
  for (const embed of [{ $type: 'future.embed#view' }, { $type: 'app.bsky.embed.record#view', record: { $type: 'app.bsky.embed.record#viewNotFound' } }, { $type: 'app.bsky.embed.video#view' }]) {
    assert.throws(() => blueskyCardHtml({ ...post, embed }), /Unsupported|Cannot render|no usable image/);
  }
  assert.throws(() => blueskyCardHtml(undefined), /unavailable/);
});

test('Bluesky fallback fetches public post media, produces a reusable blog-hosted 2x PNG', async (t) => {
  const outputDir = await mkdtemp(path.join(os.tmpdir(), 'newsletter-bluesky-'));
  t.after(() => rm(outputDir, { recursive: true, force: true }));
  const photograph = await sharp({ create: { width: 240, height: 120, channels: 3, background: '#ffcc00' } }).jpeg().toBuffer();
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(url);
    assert.ok(init.signal instanceof AbortSignal);
    if (url.startsWith('https://public.api.bsky.app/')) return new Response(JSON.stringify({ thread: { post: { ...post, embed: photo } } }));
    assert.equal(url, 'https://cdn.bsky.app/photo.jpg');
    return new Response(photograph, { headers: { 'Content-Type': 'image/jpeg' } });
  };
  const options = { url: 'https://bsky.app/profile/author.bsky.social/post/abc123', outputDir, publicBaseUrl: 'https://swizec.com/page-assets/blog/example/img/newsletter/', fetchImpl };
  const result = await renderBlueskyImage(options);
  assert.equal(new URL(calls[0]).searchParams.get('uri'), 'at://author.bsky.social/app.bsky.feed.post/abc123');
  assert.equal(new URL(calls[0]).searchParams.get('depth'), '0');
  assert.deepEqual(calls.slice(1), ['https://cdn.bsky.app/photo.jpg']);
  assert.match(result.src, /^https:\/\/swizec.com\/page-assets\/blog\/example\/img\/newsletter\/bluesky-[a-f0-9]{24}\.png$/);
  assert.equal(result.width, 600);
  const png = await readFile(result.path);
  const metadata = await sharp(png).metadata();
  assert.equal(metadata.width, 1200);
  assert.equal(metadata.height, result.height * 2);
  assert.ok(result.height > 350, 'photograph is included at readable size');
  const pixels = await sharp(png).removeAlpha().raw().toBuffer();
  let yellowPixels = 0;
  for (let i = 0; i < pixels.length; i += 3) if (pixels[i] > 230 && pixels[i + 1] > 180 && pixels[i + 2] < 30) yellowPixels++;
  assert.ok(yellowPixels > 100_000, 'the downloaded photograph is visible in the output');
  assert.deepEqual(await renderBlueskyImage(options), result);
  assert.equal(calls.length, 3, 'cached output needs only the post lookup, not another media download');
});

test('unavailable Bluesky posts and failed media downloads fail explicitly', async (t) => {
  const outputDir = await mkdtemp(path.join(os.tmpdir(), 'newsletter-bluesky-errors-'));
  t.after(() => rm(outputDir, { recursive: true, force: true }));
  const options = { url: 'https://bsky.app/profile/author.bsky.social/post/abc123', outputDir, publicBaseUrl: 'https://swizec.com/page-assets/test/' };
  await assert.rejects(renderBlueskyImage({ ...options, fetchImpl: async () => new Response('{}', { status: 404 }) }), /lookup failed \(404\)/);
  await assert.rejects(renderBlueskyImage({ ...options, fetchImpl: async () => new Response(JSON.stringify({ thread: { $type: 'app.bsky.feed.defs#notFoundPost' } })) }), /unavailable/);
  const fetchImpl = async (url) => url.startsWith('https://public.api.bsky.app/')
    ? new Response(JSON.stringify({ thread: { post: { ...post, embed: photo } } }))
    : new Response('missing', { status: 404 });
  await assert.rejects(renderBlueskyImage({ ...options, fetchImpl }), /image download failed \(404\)/);
});
