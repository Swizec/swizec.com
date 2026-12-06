import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { render } from 'takumi-js';
import { fallbackFonts } from './code-images.mjs';

const PIXEL_RATIO = 2;
const WIDTH = 600;
const escape = (value = '') => String(value).replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);
const CSS = `
  .bsky-card { background: #fff; color: #17212b; border: 1px solid #c9d4df; border-radius: 16px; padding: 24px; font-family: 'Poppins'; font-size: 16px; line-height: 26px; overflow-wrap: anywhere; }
  .author { display: flex; align-items: center; gap: 12px; margin-bottom: 18px; }
  .avatar { width: 48px; height: 48px; border-radius: 50%; }
  .display-name { font-size: 18px; font-weight: 600; line-height: 25px; }
  .handle, .timestamp, .link-url, .video-label { color: #526778; font-size: 13px; line-height: 20px; }
  .post-text { white-space: pre-wrap; margin: 0 0 18px; }
  .media { margin: 14px 0; }
  .media img, .link-card img { display: block; width: 100%; height: auto; border-radius: 8px; }
  .link-card, .quoted { border: 1px solid #c9d4df; border-radius: 10px; padding: 14px; margin-top: 14px; }
  .link-title { font-weight: 600; font-size: 17px; margin-top: 10px; }
  .link-description { margin-top: 6px; white-space: pre-wrap; }
  .quoted .author { margin-bottom: 10px; }
  .quoted .post-text { font-size: 15px; line-height: 24px; }
  .timestamp { margin-top: 20px; }
`;

function image(src, alt = '', className = '') {
  if (typeof src !== 'string' || !/^https:\/\//.test(src)) throw new Error('Bluesky embed has no usable image URL');
  return `<img src="${escape(src)}" alt="${escape(alt)}" class="${className}" />`;
}

function authorHtml(author) {
  if (!author?.handle) throw new Error('Bluesky post is missing its author');
  return `<div class="author">${author.avatar ? image(author.avatar, '', 'avatar') : ''}<div><div class="display-name">${escape(author.displayName || author.handle)}</div><div class="handle">@${escape(author.handle)}</div></div></div>`;
}

function dateHtml(date) {
  if (!date || !Number.isFinite(Date.parse(date))) return '';
  return `<div class="timestamp">${new Date(date).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC')} · Bluesky</div>`;
}

function quotedHtml(record, depth) {
  if (depth > 3) throw new Error('Bluesky quote nesting is too deep to render faithfully');
  if (record?.$type !== 'app.bsky.embed.record#viewRecord' || typeof record.value?.text !== 'string') {
    throw new Error(`Cannot render this Bluesky quoted record (${record?.$type ?? 'unavailable'})`);
  }
  return `<div class="quoted">${authorHtml(record.author)}<div class="post-text">${escape(record.value.text)}</div>${(record.embeds ?? []).map((embed) => embedHtml(embed, depth + 1)).join('')}${dateHtml(record.value.createdAt)}</div>`;
}

function embedHtml(embed, depth = 0) {
  if (!embed) return '';
  switch (embed.$type) {
    case 'app.bsky.embed.images#view':
      if (!embed.images?.length) throw new Error('Bluesky image embed contains no images');
      return embed.images.map((entry) => `<div class="media">${image(entry.fullsize || entry.thumb, entry.alt)}</div>`).join('');
    case 'app.bsky.embed.external#view': {
      const link = embed.external;
      if (!link?.uri) throw new Error('Bluesky link card is missing its URL');
      return `<div class="link-card">${link.thumb ? image(link.thumb) : ''}<div class="link-title">${escape(link.title)}</div><div class="link-description">${escape(link.description)}</div><div class="link-url">${escape(link.uri)}</div></div>`;
    }
    case 'app.bsky.embed.video#view':
      return `<div class="media">${image(embed.thumbnail, embed.alt || 'Video thumbnail')}<div class="video-label">Video · click the post to watch${embed.alt ? ` · ${escape(embed.alt)}` : ''}</div></div>`;
    case 'app.bsky.embed.record#view':
      return quotedHtml(embed.record, depth);
    case 'app.bsky.embed.recordWithMedia#view':
      return `${embedHtml(embed.media, depth)}${embedHtml(embed.record, depth + 1)}`;
    default:
      throw new Error(`Unsupported Bluesky embed: ${embed.$type ?? 'unknown'}`);
  }
}

// Unlike oEmbed's fallback blockquote, the public API includes photos, quoted
// posts, videos, and link cards. Do not silently drop any of those from email.
export function blueskyCardHtml(post) {
  if (typeof post?.record?.text !== 'string') throw new Error('Bluesky post is unavailable or has no readable content');
  return `<div class="bsky-card">${authorHtml(post.author)}<div class="post-text">${escape(post.record.text)}</div>${embedHtml(post.embed)}${dateHtml(post.record.createdAt)}</div>`;
}

let fontOptions;
function options() {
  fontOptions ??= Promise.all([
    readFile(new URL(import.meta.resolve('@takumi-rs/wasm/takumi_wasm_bg.wasm'))),
    readFile(new URL(import.meta.resolve('@fontsource/poppins/files/poppins-latin-400-normal.woff'))),
    readFile(new URL(import.meta.resolve('@fontsource/poppins/files/poppins-latin-600-normal.woff'))),
    readFile(new URL(import.meta.resolve('@fontsource/poppins/files/poppins-latin-ext-400-normal.woff'))),
    readFile(new URL(import.meta.resolve('@fontsource/poppins/files/poppins-devanagari-400-normal.woff'))),
  ]).then(([module, regular, semibold, latinExt, devanagari]) => ({
    module,
    fonts: [
      { name: 'Poppins', data: regular, weight: 400 },
      { name: 'Poppins', data: semibold, weight: 600 },
      { name: 'Poppins Latin Ext', data: latinExt, weight: 400 },
      { name: 'Poppins Devanagari', data: devanagari, weight: 400 },
    ],
    width: WIDTH * PIXEL_RATIO,
    devicePixelRatio: PIXEL_RATIO,
    format: 'png',
    emoji: 'twemoji',
    css: CSS,
  }));
  return fontOptions;
}

async function inlineImages(html, fetchImpl) {
  for (const escapedUrl of new Set([...html.matchAll(/<img src="([^"]+)"/g)].map((match) => match[1]))) {
    const url = escapedUrl.replaceAll('&amp;', '&');
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`Bluesky image download failed (${response.status})`);
    const contentType = response.headers.get('content-type')?.split(';')[0];
    if (!contentType?.startsWith('image/')) throw new Error('Bluesky media URL did not return an image');
    const data = Buffer.from(await response.arrayBuffer());
    html = html.replaceAll(`src="${escapedUrl}"`, `src="data:${contentType};base64,${data.toString('base64')}"`);
  }
  return html;
}

/** Build a blog-hosted fallback when techletter's Lambda cannot capture Bluesky. */
export async function renderBlueskyImage({ url, outputDir, publicBaseUrl, fetchImpl = fetch }) {
  const parsed = new URL(url);
  const match = /^\/profile\/([^/]+)\/post\/([^/]+)\/?$/.exec(parsed.pathname);
  if (!['bsky.app', 'www.bsky.app'].includes(parsed.hostname) || !match) throw new Error('Expected a Bluesky post URL');
  const endpoint = new URL('https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread');
  endpoint.searchParams.set('uri', `at://${decodeURIComponent(match[1])}/app.bsky.feed.post/${match[2]}`);
  endpoint.searchParams.set('depth', '0');
  endpoint.searchParams.set('parentHeight', '0');
  const response = await fetchImpl(endpoint.href, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Bluesky post lookup failed (${response.status})`);
  const { thread } = await response.json();
  const html = blueskyCardHtml(thread?.post);
  const hash = createHash('sha256').update(`v1:${CSS}:${html}`).digest('hex').slice(0, 24);
  const filename = `bluesky-${hash}.png`;
  const file = path.join(outputDir, filename);
  let png;
  try {
    png = await readFile(file);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const base = await options();
    const fonts = [...base.fonts, ...await fallbackFonts(html, fetchImpl)];
    png = Buffer.from(await render(await inlineImages(html, fetchImpl), {
      ...base,
      fonts,
      images: { fetch: fetchImpl, timeout: 30_000 },
    }));
    await mkdir(outputDir, { recursive: true });
    await writeFile(file, png);
  }
  if (png.length < 24 || png.toString('hex', 0, 8) !== '89504e470d0a1a0a') throw new Error('Bluesky card is not a PNG');
  return {
    src: new URL(filename, publicBaseUrl.endsWith('/') ? publicBaseUrl : `${publicBaseUrl}/`).href,
    path: file,
    width: png.readUInt32BE(16) / PIXEL_RATIO,
    height: png.readUInt32BE(20) / PIXEL_RATIO,
  };
}
