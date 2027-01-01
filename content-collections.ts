import { defineCollection, defineConfig } from '@content-collections/core';
import { z } from 'zod';
import { extractArticleReferences } from './lib/extract-article-references.mjs';

// Validate frontmatter and index citations. The route still renders each
// MDX body lazily through Vite rather than loading the entire archive.
const pages = defineCollection({
  name: 'pages',
  directory: 'pages',
  include: '**/*.{mdx,md}',
  schema: z.object({
    title: z.string(),
    subtitle: z.string().optional(),
    description: z.string().optional(),
    published: z.coerce.date().transform((d) => d.toISOString()).optional(),
    publishedAt: z.string().optional(),
    categories: z.string().optional(),
    // Links to published copies, added after sharing an article elsewhere.
    syndication: z.array(z.httpUrl()).optional(),
    redirect_from: z.array(z.string()).optional(),
    hero: z.string().optional(),
    image: z.string().optional(),
    // Empty YAML frontmatter (`content_upgrade:`) parses to null — accept it and normalize to undefined
    content_upgrade: z.string().nullish().transform((v) => v ?? undefined),
    // Marks a listing page: category-regex, "prefix:interviews/", or "all".
    // The catch-all appends a paginated archive and swaps in the time sidebar.
    archive: z.string().optional(),
    // Noun phrase for the archive's listing heading ("career essays" renders
    // as "Latest career essays" on the fresh view, "Career essays" when
    // paginated or filtered to a year).
    archive_heading: z.string().optional(),
    content: z.string(),
  }),
  async transform(page, { cache }) {
    const articleReferences = page._meta.path.startsWith('blog/')
      ? await cache(page.content, (source) =>
          extractArticleReferences(source, `pages/${page._meta.filePath}`))
      : [];
    return { ...page, articleReferences };
  },
});

export default defineConfig({
  content: [pages],
});
