import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { unified } from 'unified';
import rehypeStringify from 'rehype-stringify';
import { render } from 'takumi-js';
import { googleFonts } from 'takumi-js/helpers';
import { highlightCode } from '../../mdx-plugins/satteri-shiki.mjs';

const WIDTH = 600;
const PIXEL_RATIO = 2;
const FONT_SUBSETS = ['latin', 'latin-ext', 'cyrillic', 'cyrillic-ext', 'greek', 'vietnamese'];
const stringify = unified().use(rehypeStringify);

// The blog's dark Shiki block, JetBrains Mono, and macOS titlebar (see
// app/styles.css). Email cannot scroll a screenshot, so wrap long lines and
// let Takumi measure the full height instead of clipping the source.
const CSS = `
  .code-image { padding: 0 5px 5px 0; }
  .code-card { border: 1px solid #24292e; box-shadow: 4px 4px 0 #24292e; }
  .code-titlebar { height: 34px; background: #3a3a3a; display: flex; align-items: center; padding-left: 14px; gap: 8px; }
  .code-dot { display: block; width: 12px; height: 12px; border-radius: 50%; }
  pre.shiki { padding: 20px 24px; margin: 0; font-family: 'JetBrains Mono'; font-size: 16px; line-height: 24px; white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 4; }
  pre.shiki, pre.shiki span { color: var(--shiki-dark) !important; background-color: var(--shiki-dark-bg) !important; }
  pre.shiki code { font-family: inherit; }
`;

let renderOptions;
function getRenderOptions() {
  renderOptions ??= Promise.all([
    readFile(new URL(import.meta.resolve('@takumi-rs/wasm/takumi_wasm_bg.wasm'))),
    ...FONT_SUBSETS.map((subset) => readFile(new URL(import.meta.resolve(`@fontsource/jetbrains-mono/files/jetbrains-mono-${subset}-400-normal.woff`)))),
  ]).then(([module, ...fonts]) => ({
    module,
    // Takumi 2.14 needs distinct family names to walk the local subsets as
    // fallbacks; registering every subset as the same face replaces glyphs.
    fonts: fonts.map((data, index) => ({ name: index === 0 ? 'JetBrains Mono' : `JetBrains Mono ${FONT_SUBSETS[index]}`, data, weight: 400, style: 'normal' })),
    width: WIDTH * PIXEL_RATIO,
    devicePixelRatio: PIXEL_RATIO,
    format: 'png',
    // Like the blog's OG cards, use Takumi's Twemoji images. JetBrains Mono
    // has no emoji glyphs, so `from-font` would silently produce empty boxes.
    emoji: 'twemoji',
    css: CSS,
  }));
  return renderOptions;
}

export async function fallbackFonts(code, fetchImpl = fetch) {
  // Takumi does not read system fonts. Fetch only the Unicode-range subsets
  // this image needs, rather than bundling a multi-megabyte CJK font. The PNG
  // is cached, so a retry or deployment needs no fonts from the network.
  const characters = [...new Set(code.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uffef]/gu) ?? [])].join('');
  if (!characters) return [];
  const families = /\p{Script=Hangul}/u.test(characters) ? ['Noto Sans KR', 'Noto Sans JP'] : ['Noto Sans JP'];
  return googleFonts({ families, fetch: fetchImpl, timeout: 30_000 });
}

function imageDimensions(png) {
  if (png.length < 24 || png.toString('hex', 0, 8) !== '89504e470d0a1a0a') {
    throw new Error('Newsletter code image is not a PNG');
  }
  return {
    width: png.readUInt32BE(16) / PIXEL_RATIO,
    height: png.readUInt32BE(20) / PIXEL_RATIO,
  };
}

/** Render a fenced block once and return its future deployed URL. */
export async function renderCodeImage({ code, lang, meta = '', outputDir, publicBaseUrl, fetchImpl = fetch }) {
  const highlighted = await highlightCode(code, lang, meta);
  const html = `<div class="code-image"><div class="code-card"><div class="code-titlebar"><span class="code-dot" style="background:#ff5f57"></span><span class="code-dot" style="background:#febc2e"></span><span class="code-dot" style="background:#28c840"></span></div>${stringify.stringify(highlighted)}</div></div>`;
  const hash = createHash('sha256').update(`v2:${WIDTH}:${PIXEL_RATIO}:${CSS}:${html}`).digest('hex').slice(0, 24);
  const filename = `code-${hash}.png`;
  const filePath = path.join(outputDir, filename);
  let png;
  try {
    png = await readFile(filePath);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const options = await getRenderOptions();
    try {
      const fonts = [...options.fonts, ...await fallbackFonts(code, fetchImpl)];
      png = Buffer.from(await render(html, {
        ...options,
        fonts,
        images: { fetch: fetchImpl, timeout: 30_000 },
      }));
    } catch (cause) {
      throw new Error(`Could not render newsletter code image (check emoji/font downloads): ${cause.message}`, { cause });
    }
    await mkdir(outputDir, { recursive: true });
    await writeFile(filePath, png);
  }
  return {
    src: new URL(filename, publicBaseUrl.endsWith('/') ? publicBaseUrl : `${publicBaseUrl}/`).href,
    path: filePath,
    ...imageDimensions(png),
  };
}
