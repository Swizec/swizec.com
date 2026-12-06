import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import { renderCodeImage } from '../scripts/newsletter/code-images.mjs';

test('code images use blog syntax colors, deploy-ready URLs, and reusable 2x PNGs', async (t) => {
  const outputDir = await mkdtemp(path.join(os.tmpdir(), 'newsletter-code-'));
  t.after(() => rm(outputDir, { recursive: true, force: true }));
  const options = {
    code: 'const greeting = "Hello newsletter";\n\nconsole.log(greeting);',
    lang: 'js',
    outputDir,
    publicBaseUrl: 'https://swizec.com/page-assets/blog/example/img/newsletter/',
  };
  const result = await renderCodeImage(options);
  assert.equal(result.width, 600);
  assert.equal(result.src, `${options.publicBaseUrl}${path.basename(result.path)}`);
  assert.match(result.src, /code-[a-f0-9]{24}\.png$/);
  const png = await readFile(result.path);
  const metadata = await sharp(png).metadata();
  assert.equal(metadata.format, 'png');
  assert.equal(metadata.width, result.width * 2);
  assert.equal(metadata.height, result.height * 2);

  // Inspect the code area (excluding the colored titlebar dots): Shiki's
  // github-dark keywords and string literals must survive the rasterization.
  const pixels = await sharp(png).extract({ left: 50, top: 110, width: 1100, height: 100 }).removeAlpha().raw().toBuffer();
  const colors = new Set();
  for (let i = 0; i < pixels.length; i += 3) colors.add(pixels.subarray(i, i + 3).toString('hex'));
  assert.ok(colors.has('f97583'), 'keyword color is present');
  assert.ok(colors.has('9ecbff'), 'string color is present');

  const before = await stat(result.path);
  assert.deepEqual(await renderCodeImage(options), result);
  assert.equal((await stat(result.path)).mtimeMs, before.mtimeMs, 'cached PNG is not rewritten');
  const changed = await renderCodeImage({ ...options, code: 'const greeting = "Updated";' });
  assert.notEqual(changed.src, result.src, 'changed source gets a new deploy URL');
});

test('unknown languages remain legible and long unbroken lines expand the image height', async (t) => {
  const outputDir = await mkdtemp(path.join(os.tmpdir(), 'newsletter-code-wrap-'));
  t.after(() => rm(outputDir, { recursive: true, force: true }));
  const options = {
    code: '<plain text with no supported language>',
    lang: 'unknown-language',
    outputDir,
    publicBaseUrl: 'https://swizec.com/page-assets/blog/example/img/newsletter',
  };
  const short = await renderCodeImage(options);
  const long = await renderCodeImage({ ...options, code: 'abcdefghij'.repeat(30) });
  assert.equal(short.width, 600);
  assert.equal(long.width, 600);
  assert.ok(long.height >= short.height + 96, 'long source wraps instead of being clipped');
  const png = await readFile(long.path);
  const { channels } = await sharp(png).extract({
    left: 50,
    top: Math.round((long.height - 50) * 2),
    width: 1050,
    height: 40,
  }).removeAlpha().stats();
  assert.ok(channels.every((channel) => channel.stdev > 10), 'last wrapped line contains visible text');
});

test('installed Unicode subsets draw Latin extensions, Greek, and Cyrillic instead of missing-glyph boxes', async (t) => {
  const outputDir = await mkdtemp(path.join(os.tmpdir(), 'newsletter-code-glyphs-'));
  t.after(() => rm(outputDir, { recursive: true, force: true }));
  const options = {
    outputDir,
    publicBaseUrl: 'https://swizec.com/page-assets/blog/example/img/newsletter/',
    fetchImpl: () => { throw new Error('Local font subsets must not need the network'); },
  };
  // U+0378 is unassigned and renders as the missing-glyph box. Each actual
  // supported character must produce a different bitmap from that box.
  const missing = await renderCodeImage({ ...options, code: '\u0378' });
  const missingPng = await readFile(missing.path);
  for (const code of ['Ž', 'Ω', 'Ж']) {
    const actual = await renderCodeImage({ ...options, code });
    assert.notDeepEqual(await readFile(actual.path), missingPng, `${code} has a real glyph`);
  }
});

test('emoji use Takumi image assets and CJK uses a downloaded font subset, with no network in tests', async (t) => {
  const outputDir = await mkdtemp(path.join(os.tmpdir(), 'newsletter-code-emoji-'));
  t.after(() => rm(outputDir, { recursive: true, force: true }));
  const calls = [];
  const font = await readFile(new URL('./fixtures/newsletter-fonts/noto-sans-jp-test-subset.ttf', import.meta.url));
  const fetchImpl = async (url, options) => {
    assert.ok(options.signal, 'asset downloads carry their timeout signal');
    calls.push(String(url));
    const parsed = new URL(url);
    if (parsed.hostname === 'fonts.googleapis.com') {
      assert.match(parsed.searchParams.get('family'), /Noto Sans JP/);
      return new Response('@font-face { font-family: "Noto Sans JP"; font-style: normal; font-weight: 400; src: url(https://newsletter-fonts.example/noto-test.ttf); unicode-range: U+65E5,U+672C,U+8A9E; }');
    }
    if (parsed.hostname === 'newsletter-fonts.example') return new Response(font);
    assert.match(parsed.pathname, /\/(?:1f44b|1f680)\.svg$/);
    return new Response('<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36"><circle cx="18" cy="18" r="17" fill="#ff00ff"/></svg>', { headers: { 'Content-Type': 'image/svg+xml' } });
  };
  const options = {
    code: 'Hello 👋 🚀 日本語',
    outputDir,
    publicBaseUrl: 'https://swizec.com/page-assets/blog/example/img/newsletter/',
    fetchImpl,
  };
  const result = await renderCodeImage(options);
  const png = await readFile(result.path);
  const pixels = await sharp(png).extract({ left: 50, top: 110, width: 1000, height: 44 }).removeAlpha().raw().toBuffer();
  let emojiPixels = 0;
  for (let i = 0; i < pixels.length; i += 3) {
    if (pixels[i] === 255 && pixels[i + 1] === 0 && pixels[i + 2] === 255) emojiPixels++;
  }
  assert.ok(emojiPixels > 100, 'emoji SVGs appear in the code line');
  assert.ok(calls.some((url) => url.includes('newsletter-fonts.example')), 'CJK glyph data was loaded');
  assert.equal(calls.filter((url) => /\/(?:1f44b|1f680)\.svg$/.test(new URL(url).pathname)).length, 2);
  const missing = await renderCodeImage({ ...options, code: 'Hello 👋 🚀 \u0378\u0378\u0378' });
  assert.notDeepEqual(png, await readFile(missing.path), 'Japanese characters are not missing-glyph boxes');
  const previousCalls = calls.length;
  assert.deepEqual(await renderCodeImage(options), result);
  assert.equal(calls.length, previousCalls, 'cached images need no new emoji or font downloads');
});

test('failed glyph downloads fail clearly and do not cache an incomplete code image', async (t) => {
  const outputDir = await mkdtemp(path.join(os.tmpdir(), 'newsletter-code-glyph-error-'));
  t.after(() => rm(outputDir, { recursive: true, force: true }));
  await assert.rejects(renderCodeImage({
    code: 'Hello 👋',
    outputDir,
    publicBaseUrl: 'https://swizec.com/page-assets/blog/example/img/newsletter/',
    fetchImpl: async () => new Response('Unavailable', { status: 404 }),
  }), /Could not render newsletter code image.*HTTP 404/);
  assert.deepEqual(await readdir(outputDir), []);
});
