import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseEnv } from 'node:util';
import matter from 'gray-matter';
import { assetUrl, newsletterAssets, SITE_URL } from './assets.mjs';
import { renderNewsletter } from './render.mjs';
import { renderCodeImage } from './code-images.mjs';

export async function loadNewsletterEnv(root = process.cwd()) {
  const mode = process.env.NODE_ENV ?? 'development';
  for (const name of [`.env.${mode}.local`, '.env.local', `.env.${mode}`, '.env']) {
    try {
      const env = parseEnv(await readFile(path.join(root, name), 'utf8'));
      for (const [key, value] of Object.entries(env)) process.env[key] ??= value;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
}

async function readArticle(file, root) {
  const relative = path.relative(path.join(root, 'pages'), file).split(path.sep).join('/');
  if (!/^blog\/.+\/index\.mdx?$/.test(relative)) throw new Error('Choose a pages/blog/<slug>/index.mdx article');
  const { data, content } = matter(await readFile(file, 'utf8'));
  if (typeof data.title !== 'string' || !data.title.trim()) throw new Error(`Missing article title: ${file}`);
  return { file, relative, data, content, published: Date.parse(data.published), articleUrl: `${SITE_URL}/${relative.replace(/index\.mdx?$/, '')}` };
}

export async function selectNewsletterArticle({ root = process.cwd(), article } = {}) {
  if (article) return readArticle(path.resolve(root, article), root);
  const candidates = [];
  const blog = path.join(root, 'pages/blog');
  for (const entry of await readdir(blog, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    for (const name of ['index.mdx', 'index.md']) {
      const file = path.join(blog, entry.name, name);
      try {
        const candidate = await readArticle(file, root);
        if (Number.isFinite(candidate.published)) candidates.push(candidate);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
  }
  candidates.sort((a, b) => b.published - a.published || a.relative.localeCompare(b.relative));
  if (!candidates.length) throw new Error('No dated blog article found for the newsletter');
  if (candidates[1]?.published === candidates[0].published) {
    throw new Error('Several articles share the latest published date; choose one with --article pages/blog/<slug>/index.mdx');
  }
  return candidates[0];
}

export async function prepareNewsletter({ root = process.cwd(), article, fetchImpl = fetch } = {}) {
  const selected = await selectNewsletterArticle({ root, article });
  const assets = newsletterAssets(selected.file, { root });
  const codeDirectory = path.join(path.dirname(selected.file), 'img/newsletter');
  const codeRelative = path.relative(path.join(root, 'pages'), codeDirectory).split(path.sep).join('/');
  const html = await renderNewsletter({
    markdown: selected.content,
    articleUrl: selected.articleUrl,
    resolveAsset: assets.resolve,
    fetchImpl,
    renderCode: async (code) => {
      const image = await renderCodeImage({ ...code, outputDir: codeDirectory, publicBaseUrl: assetUrl(codeRelative) + '/', fetchImpl });
      await assets.record(image.path);
      return image;
    },
    renderBluesky: async ({ url }) => {
      const { renderBlueskyImage } = await import('./bluesky-image.mjs');
      const image = await renderBlueskyImage({ url, outputDir: codeDirectory, publicBaseUrl: assetUrl(codeRelative) + '/', fetchImpl });
      await assets.record(image.path);
      return image;
    },
  });
  await assets.save();
  const preview = path.join(root, '.cache/newsletters', path.basename(path.dirname(selected.file)) + '.html');
  await mkdir(path.dirname(preview), { recursive: true });
  await writeFile(preview, html);
  return { file: selected.file, articleUrl: selected.articleUrl, subject: selected.data.title, previewText: selected.data.description ?? selected.data.subtitle ?? '', html, preview };
}
