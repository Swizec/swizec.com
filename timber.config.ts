import { nitro } from '@timber-js/app/adapters/nitro';
import {
  satteriNewsletterCleanup,
  satteriEmbeds,
  satteriStaticFiles,
  satteriInlineCodeLang,
  satteriHeadings,
  satteriShiki,
  satteriArticleReferences,
} from './mdx-plugins/index.mjs';

const vercelOutputDirectory = new URL('./.vercel/output', import.meta.url).pathname;

export default {
  // Dedupe refetching of matching layouts across client navigations
  // (disabled by default as of alpha.181).
  clientSegmentCache: true,
  adapter: nitro({
    preset: 'vercel',
    compress: false,
    nitroConfig: {
      output: {
        dir: vercelOutputDirectory,
      },
    },
  }),
  // MDX pipeline (Satteri visitor plugins, see mdx-plugins/). Order matters:
  // embeds must run before static files so giphy:/youtube image URLs are
  // gone by the time it looks for local files.
  mdx: {
    mdastPlugins: [satteriNewsletterCleanup, satteriEmbeds(), satteriStaticFiles(), satteriInlineCodeLang],
    hastPlugins: [satteriHeadings(), satteriShiki, satteriArticleReferences()],
    // Parse GitHub-flavored Markdown, including article tables.
    features: { gfm: true, frontmatter: true },
  },
  pageExtensions: ['tsx', 'ts', 'jsx', 'js', 'mdx'],
};
