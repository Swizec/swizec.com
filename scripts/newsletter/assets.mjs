import { copyFile, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const ASSET_MANIFEST = 'newsletter-assets.json';
export const SITE_URL = 'https://swizec.com';

function inside(base, file) {
  const rel = path.relative(base, file);
  if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error(`Newsletter asset must be inside pages/: ${file}`);
  }
  return rel.split(path.sep).join('/');
}

export function assetUrl(relativePath) {
  return `${SITE_URL}/${relativePath.split('/').map(encodeURIComponent).join('/')}`;
}

// Record exactly the files the email needs. Vite hashes imported body images;
// copy these files to their article-relative URLs when the article deploys.
export function newsletterAssets(articleFile, { root = process.cwd() } = {}) {
  const pages = path.join(root, 'pages');
  const directory = path.dirname(articleFile);
  const assets = new Set();

  async function assetPath(base, reference) {
    // Authored paths may contain literal percent signs. Match the blog's
    // resolution order: the on-disk name first, then a URL-decoded name.
    const literal = path.resolve(base, reference);
    try {
      await stat(literal);
      return literal;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    return path.resolve(base, decodeURIComponent(reference));
  }

  async function record(file) {
    const rel = inside(pages, file);
    if (!(await stat(file)).isFile()) throw new Error(`Not an asset file: ${file}`);
    assets.add(rel);
    return assetUrl(rel);
  }

  return {
    record,
    async resolve(url) {
      if (/^(?:https?:)?\/\//i.test(url)) {
        const absolute = new URL(url, SITE_URL);
        if (absolute.origin !== SITE_URL) return absolute.href;
        url = absolute.pathname + absolute.search + absolute.hash;
      }
      if (/^[a-z][a-z\d+.-]*:/i.test(url)) return url;
      if (url.startsWith('#')) return `${SITE_URL}/${inside(pages, articleFile).replace(/index\.mdx?$/, '')}${url}`;
      const suffixIndex = url.search(/[?#]/);
      const pathname = suffixIndex < 0 ? url : url.slice(0, suffixIndex);
      const suffix = suffixIndex < 0 ? '' : url.slice(suffixIndex);
      if (pathname.startsWith('/page-assets/')) {
        return (await record(await assetPath(pages, pathname.slice('/page-assets/'.length)))) + suffix;
      }
      if (pathname.startsWith('/pages/')) {
        return (await record(await assetPath(pages, pathname.slice('/pages/'.length)))) + suffix;
      }
      // Already-canonical article assets still need recording: linking to a
      // public path alone does not make Vite include an unimported file.
      if (/^\/blog\/[^/]+\/.+\.[^/]+$/.test(pathname) && !/\.mdx?$/i.test(pathname)) {
        return (await record(await assetPath(pages, pathname.slice(1)))) + suffix;
      }
      if (pathname.startsWith('/')) return `${SITE_URL}${url}`;
      // Relative article links remain links; only file assets need a CDN alias.
      if (!path.extname(pathname) || /\.mdx?$/i.test(pathname)) {
        const file = path.resolve(directory, decodeURIComponent(pathname));
        const rel = inside(pages, file).replace(/(?:\/index)?\.mdx?$/i, '');
        return `${SITE_URL}/${rel}${suffix}`;
      }
      return (await record(await assetPath(directory, pathname))) + suffix;
    },
    async save() {
      const manifest = path.join(directory, ASSET_MANIFEST);
      // Keep old hashed code images deployed: already-sent emails can still
      // reference them after a later edit to the article.
      try {
        for (const rel of JSON.parse(await readFile(manifest, 'utf8')).assets) assets.add(rel);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      await writeFile(manifest, JSON.stringify({ assets: [...assets].sort() }, null, 2) + '\n');
      return manifest;
    },
  };
}

export async function copyNewsletterAssets({ root = process.cwd(), output = path.join(root, '.vercel/output/static') } = {}) {
  const pages = path.join(root, 'pages');
  const assets = new Set();
  async function scan(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) await scan(file);
      else if (entry.name === ASSET_MANIFEST) {
        for (const rel of JSON.parse(await readFile(file, 'utf8')).assets) assets.add(rel);
      }
    }
  }
  await scan(pages);
  for (const rel of assets) {
    const source = path.resolve(pages, rel);
    const normalized = inside(pages, source);
    const destination = path.join(output, normalized);
    await mkdir(path.dirname(destination), { recursive: true });
    // Preserve bytes, including GIF animation and crisp generated code.
    await copyFile(source, destination);
  }
  return assets.size;
}
