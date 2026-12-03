import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkRehype from 'remark-rehype';
import rehypeStringify from 'rehype-stringify';
import { remarkNewsletterCleanup } from '../mdx-plugins/newsletter-cleanup.mjs';

// Match the MDX pipeline's GFM support and newsletter cleanup. Raw HTML
// already present in an excerpt passes through to the feed unchanged.
export const rssMarkdown = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkNewsletterCleanup)
  .use(remarkRehype, { allowDangerousHtml: true })
  .use(rehypeStringify, { allowDangerousHtml: true });
