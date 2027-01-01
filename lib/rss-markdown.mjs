import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkRehype from 'remark-rehype';
import rehypeStringify from 'rehype-stringify';
import { decodeHTML, escapeAttribute } from 'entities';
import { remarkNewsletterCleanup } from '../mdx-plugins/newsletter-cleanup.mjs';

// Keep fenced and inline code literal. Skip MDX scaffolding only at the
// document level, before newsletter cleanup looks for the first paragraph.
function feedProse() {
  return (tree, file) => {
    if (!file.data.articleUrl) return;
    tree.children = tree.children.filter(node => {
      if (node.type !== 'paragraph') return true;
      const source = file.value.slice(node.position.start.offset, node.position.end.offset);
      return !/^(?:import [^\n]+ from ['"]|\{\/\*[\s\S]*?\*\/\}$)/.test(source);
    });
  };
}

function absolute(value, articleUrl) {
  try {
    const url = new URL(value, value.startsWith('#') ? articleUrl : `${articleUrl}/`);
    if (['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol)) return url.href;
  } catch {
    // A broken link in a historical post shouldn't take the feed down.
  }
}

function link(href, label) {
  return {
    type: 'element', tagName: 'a', properties: { href },
    children: [{ type: 'text', value: label }],
  };
}

// A feed reader cannot run the blog's embed widgets. Put the original
// destination in their place, with no external requests while generating XML.
function imageEmbed(src, alt) {
  if (src.startsWith('giphy:')) {
    const query = src.slice(6).replaceAll('_', ' ');
    return link(`https://giphy.com/search/${encodeURIComponent(query)}`, alt || `Giphy: ${query}`);
  }
  if (/^https?:\/\/(?:(?:www|m|mobile)\.)?(?:youtu\.be|youtube\.com|twitter\.com|x\.com|bsky\.app|codesandbox\.io)\//i.test(src)) {
    return link(src, alt || src);
  }
}

// Only keep simple inline formatting from raw HTML. Never ship scripts,
// forms, component source, event handlers or embedded frames to a reader.
function rawHtml(value, articleUrl) {
  if (/^<\/?(?:br|strong|em|b|i|code|kbd|samp)\s*\/?>$|^<\/a>$/i.test(value)) {
    return { type: 'raw', value };
  }
  if (/^<a\s/i.test(value)) {
    const href = value.match(/\shref=(["'])(.*?)\1/i)?.[2];
    const url = href && absolute(decodeHTML(href), articleUrl);
    return { type: 'raw', value: url ? `<a href="${escapeAttribute(url)}">` : '<a>' };
  }
  if (/^<iframe\s/i.test(value)) {
    const src = value.match(/\ssrc=(["'])(.*?)\1/i)?.[2];
    return link((src && absolute(decodeHTML(src), articleUrl)) || articleUrl, 'Open embedded media');
  }
  const pre = value.match(/^<pre\b[^>]*>(?:<code\b[^>]*>)?([\s\S]*?)(?:<\/code>)?<\/pre>$/i);
  if (pre) return { type: 'element', tagName: 'pre', properties: {}, children: [{ type: 'text', value: decodeHTML(pre[1]) }] };
  return { type: 'text', value: '' };
}

function feedLinks() {
  return async (tree, file) => {
    const { articleUrl, loadAssets } = file.data;
    if (!articleUrl) return;

    // Run after remark-rehype so reference links and GFM autolinks have the
    // same shape as ordinary Markdown links.
    const links = [];
    function visit(node) {
      if (node.type === 'raw') return rawHtml(node.value, articleUrl);
      if (node.tagName === 'img') {
        // Some migrated WordPress articles have stray ![]() placeholders.
        if (!node.properties.src) return { type: 'text', value: node.properties.alt || '' };
        const embed = imageEmbed(node.properties.src, node.properties.alt);
        if (embed) return embed;
      }
      if (node.tagName === 'p' && /^<video\b/.test(node.children[0]?.value)) {
        return link(articleUrl, 'Watch the video in the article');
      }
      if (node.tagName === 'img' || node.tagName === 'a') links.push(node.properties);
      if (node.children) node.children = node.children.map(visit);
      return node;
    }
    visit(tree);

    let assets;
    for (const props of links) {
      const key = 'src' in props ? 'src' : 'href';
      const url = props[key];
      if (!url) { delete props[key]; continue; }
      if (!/^(?:[a-z][a-z\d+.-]*:|\/|#)/i.test(url)) {
        assets ??= await loadAssets?.() ?? {};
        // remark-rehype percent-encodes emoji and non-ASCII characters.
        // Prefer the literal key because some old filenames contain escapes.
        let name = url;
        if (!Object.hasOwn(assets, name)) {
          try { name = decodeURIComponent(url); } catch { /* malformed escape */ }
        }
        if (Object.hasOwn(assets, name)) {
          // Vite may inline a very small local image as a data URI.
          props[key] = new URL(assets[name], articleUrl).href;
          continue;
        }
      }
      props[key] = absolute(url, articleUrl);
    }
  };
}

export const rssMarkdown = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(feedProse)
  .use(remarkNewsletterCleanup)
  .use(remarkRehype, { allowDangerousHtml: true })
  .use(feedLinks)
  .use(rehypeStringify, { allowDangerousHtml: true });
