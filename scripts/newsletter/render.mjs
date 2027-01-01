import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkRehype from 'remark-rehype';
import rehypeStringify from 'rehype-stringify';
import { htmlToHast } from 'satteri';
import { youtubeEmbed } from '../../mdx-plugins/youtube.mjs';
import { twitterEmbed } from '../../mdx-plugins/twitter.mjs';
import { blueskyEmbed } from '../../mdx-plugins/bluesky.mjs';

// Same screenshot service as techletter.app. Its response is JSON containing
// the finished image URL, not an image suitable for putting directly in src.
export const SCREENSHOT_ENDPOINT = 'https://mskj2vd0r9.execute-api.us-east-1.amazonaws.com/dev2/embed';

const raw = (value) => ({ type: 'html', value });
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c]);
const text = (value) => ({ type: 'text', value });
const attachment = /\.(?:pdf|zip|tar|gz|docx?|xlsx?|pptx?|mp3|mp4|mov|webm|txt|csv|json|xml|png|jpe?g|gif|webp|avif|svg)(?:[?#]|$)/i;

function absoluteUrl(value, articleUrl) {
  return new URL(value, articleUrl).href;
}

function imageHtml({ src, width, height }, alt, href) {
  // Keep the aspect ratio at a 600px email width, including high-DPI code.
  const displayWidth = width ? Math.min(width, 600) : undefined;
  const displayHeight = width && height ? Math.round(height * displayWidth / width) : undefined;
  return `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}"${href ? ` data-newsletter-href="${escapeHtml(href)}"` : ''}${displayWidth ? ` width="${displayWidth}"` : ''}${displayHeight ? ` height="${displayHeight}"` : ''} style="max-width:100%;height:auto;display:block;border:0;" />`;
}

function linkedImage(image, href, alt) {
  // Defer wrapping until authored Markdown and HTML links share one tree.
  // This keeps source destinations without nesting anchors inside user links.
  return raw(imageHtml(image, alt, href));
}

function linkImages(node, articleUrl, insideLink = false) {
  const linked = insideLink || node.tagName === 'a';
  node.children = node.children?.map((child) => {
    linkImages(child, articleUrl, linked);
    if (child.type !== 'element' || child.tagName !== 'img') return child;
    const href = child.properties.dataNewsletterHref ?? articleUrl;
    delete child.properties.dataNewsletterHref;
    return linked ? child : {
      type: 'element', tagName: 'a', properties: { href }, children: [child],
    };
  });
}

function sparkJoyHtml(articleUrl) {
  // Liquid must remain literal inside the href so Kit can personalize it.
  // Spans also work when the marker occurs inside a Markdown paragraph.
  const buttons = [
    ['thumbsdown', 'sparkjoy_down', '👎', 'No, I did not enjoy this email'],
    ['thumbsup', 'sparkjoy_up', '👍', 'Yes, I enjoyed this email'],
  ]
    .map(([vote, content, emoji, label]) => `<a href="${escapeHtml(articleUrl)}?vote=${vote}&amp;utm_content=${content}&amp;email={{ subscriber.email_address | url_encode }}#feedback" aria-label="${label}" style="display:inline-block;padding:12px 20px;font-size:36px;line-height:48px;text-decoration:none;">${emoji}</a>`)
    .join('');
  return `<span style="display:block;text-align:center;margin:24px 0;"><span style="display:block;font-size:22px;font-weight:bold;">Did you enjoy this email?</span>${buttons}</span>`;
}

function snippets(value, articleUrl) {
  const nodes = [];
  const pattern = /\[\s*(name|sparkjoy)\s*\|([^\]\r\n]*)\]/g;
  let start = 0;
  for (const match of value.matchAll(pattern)) {
    if (match.index > start) nodes.push(text(value.slice(start, match.index)));
    if (match[1] === 'sparkjoy') {
      const slug = match[2].trim();
      const target = slug ? `https://swizec.com/blog/${encodeURIComponent(slug)}/` : articleUrl;
      nodes.push(raw(sparkJoyHtml(target)));
    } else {
      nodes.push(raw(`{% if subscriber.first_name != blank %}{{ subscriber.first_name | truncatewords: 1, "" | capitalize }}{% else %}${escapeHtml(match[2])}{% endif %}`));
    }
    start = match.index + match[0].length;
  }
  if (start < value.length) nodes.push(text(value.slice(start)));
  return nodes;
}

function standaloneUrl(node) {
  if (node.type !== 'paragraph' || node.children?.length !== 1) return null;
  const child = node.children[0];
  if (child.type === 'text') return child.value.trim();
  if (child.type === 'image') return child.url;
  if (child.type === 'link' && child.children.length === 1 && child.children[0].value === child.url) return child.url;
  return null;
}

// Remove MDX comments before Markdown parsing can turn punctuation inside
// them into emphasis/links. Position ranges protect literal code examples.
function withoutMdxComments(markdown, tree) {
  const literals = [];
  const html = [];
  function visit(node) {
    if (node.type === 'code' || node.type === 'inlineCode') {
      literals.push([node.position.start.offset, node.position.end.offset]);
    } else if (node.type === 'html') html.push(node);
    else node.children?.forEach(visit);
  }
  visit(tree);
  let depth = 0;
  let start = 0;
  for (const node of html.sort((a, b) => a.position.start.offset - b.position.start.offset)) {
    for (const tag of node.value.matchAll(/<(\/?)(?:pre|code|kbd|samp)\b[^>]*>/gi)) {
      if (tag[0].endsWith('/>')) continue;
      const offset = node.position.start.offset + tag.index;
      if (!tag[1] && depth++ === 0) start = offset;
      if (tag[1] && depth > 0 && --depth === 0) literals.push([start, offset + tag[0].length]);
    }
  }
  if (depth > 0) literals.push([start, markdown.length]);

  return markdown.replace(/\{\/\*[\s\S]*?\*\/\}/g, (comment, offset) => {
    const escaped = markdown.slice(0, offset).match(/\\+$/)?.[0].length % 2 === 1;
    return escaped || literals.some(([start, end]) => offset >= start && offset < end) ? comment : '';
  });
}

function firstElement(node, tagName) {
  if (node.type === 'element' && node.tagName === tagName) return node;
  for (const child of node.children ?? []) {
    const found = firstElement(child, tagName);
    if (found) return found;
  }
}

function htmlText(node) {
  if (node.type === 'text') return node.value;
  if (node.tagName === 'br') return '\n';
  return (node.children ?? []).map(htmlText).join('');
}

/**
 * Render an article body (frontmatter already removed) for Kit's HTML editor.
 * resolveAsset stages local assets at URLs that will exist after deployment;
 * renderCode generates the blog's syntax-highlighted Takumi image.
 */
export async function renderNewsletter({
  markdown,
  articleUrl,
  resolveAsset = (url) => absoluteUrl(url, articleUrl),
  renderCode,
  renderBluesky,
  fetchImpl = fetch,
  giphyApiKey = process.env.GIPHY_API_KEY,
}) {
  const processor = unified().use(remarkParse).use(remarkGfm);
  let tree = processor.parse(markdown);
  if (markdown.includes('{/*')) tree = processor.parse(withoutMdxComments(markdown, tree));
  const definitions = new Map();
  const captures = new Map();
  const blueskyImages = new Map();
  const embeds = { components: new Set() };

  function collectDefinitions(node) {
    if (node.type === 'definition') definitions.set(node.identifier.toUpperCase(), node);
    node.children?.forEach(collectDefinitions);
  }
  collectDefinitions(tree);

  async function capture(url) {
    if (!captures.has(url)) {
      captures.set(url, (async () => {
        const endpoint = new URL(SCREENSHOT_ENDPOINT);
        endpoint.searchParams.set('url', url);
        const response = await fetchImpl(endpoint.href, { signal: AbortSignal.timeout(60_000) });
        if (!response.ok) throw new Error(`Screenshot service failed (${response.status}) for ${url}`);
        const result = await response.json();
        if (result.status !== 'success' || !/^https?:\/\//.test(result.url ?? '')) {
          throw new Error(`Screenshot service returned no image for ${url}`);
        }
        return result.url;
      })());
    }
    return captures.get(url);
  }

  async function embed(url, alt = '') {
    if (url.startsWith('giphy:')) {
      const query = url.slice(6).replaceAll('_', ' ').trim();
      const searchUrl = `https://giphy.com/search/${encodeURIComponent(query)}`;
      if (!giphyApiKey) return raw(`<a href="${searchUrl}">Giphy: ${escapeHtml(query)}</a>`);
      const endpoint = new URL('https://api.giphy.com/v1/gifs/search');
      endpoint.searchParams.set('api_key', giphyApiKey);
      endpoint.searchParams.set('q', query);
      endpoint.searchParams.set('limit', '1');
      const response = await fetchImpl(endpoint.href, { signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error(`Giphy search failed (${response.status})`);
      const { data } = await response.json();
      const gif = data?.[0];
      if (!gif) return raw(`<a href="${searchUrl}">Giphy: ${escapeHtml(query)}</a>`);
      return linkedImage({ src: gif.images.downsized.url }, `https://giphy.com/gifs/${gif.id}`, gif.title || query);
    }

    const youtube = youtubeEmbed(url, embeds);
    if (youtube) {
      const id = youtube.attributes.find((attribute) => attribute.name === 'videoId').value;
      // Matches the blog's lite-youtube facade; hqdefault exists even when
      // YouTube has no maxresdefault thumbnail for an older video.
      return linkedImage({ src: `https://i.ytimg.com/vi/${encodeURIComponent(id)}/hqdefault.jpg`, width: 480, height: 360 }, url, alt || 'Watch on YouTube');
    }
    const canonical = url.replace(/^https?:\/\/(?:m|mobile)\.twitter\.com\//, 'https://twitter.com/');
    const social = twitterEmbed(canonical, embeds) ?? blueskyEmbed(canonical, embeds);
    if (social) {
      const source = social.attributes.find((attribute) => attribute.name === 'url').value;
      let image;
      try {
        image = { src: await capture(source) };
      } catch (error) {
        if (social.name !== 'BlueskyEmbed' || !renderBluesky) throw error;
        // The current legacy Lambda does not recognize bsky.app. Prefer its
        // screenshot when available, then render the public post via Takumi.
        if (!blueskyImages.has(source)) {
          console.warn('Bluesky screenshot unavailable; rendering post image instead');
          blueskyImages.set(source, renderBluesky({ url: source }));
        }
        image = await blueskyImages.get(source);
      }
      return linkedImage(image, url, alt || (social.name === 'TweetEmbed' ? 'View post on Twitter' : 'View post on Bluesky'));
    }
    return null;
  }

  async function transform(node) {
    if (node.type === 'linkReference' || node.type === 'imageReference') {
      const definition = definitions.get(node.identifier.toUpperCase());
      if (definition) node = { ...node, type: node.type === 'linkReference' ? 'link' : 'image', url: definition.url, title: definition.title };
    }
    if (node.type === 'code') {
      if (!renderCode) throw new Error('Newsletter code blocks require a Takumi image renderer');
      const image = await renderCode({ code: node.value, lang: node.lang ?? '', meta: node.meta ?? '' });
      return linkedImage(image, articleUrl, node.value);
    }
    if (node.type === 'inlineCode') return node;
    if (node.type === 'text') return snippets(node.value, articleUrl);
    if (node.type === 'html') {
      if (/<pre\b/i.test(node.value)) {
        if (!renderCode) throw new Error('Newsletter code blocks require a Takumi image renderer');
        let value = node.value;
        for (const match of [...value.matchAll(/<pre\b[^>]*>[\s\S]*?<\/pre\s*>/gi)].reverse()) {
          const pre = firstElement(htmlToHast(match[0]), 'pre');
          const code = firstElement(pre, 'code') ?? pre;
          const classes = [...(pre.properties.className ?? []), ...(code.properties.className ?? [])];
          const lang = classes.find((name) => /^(?:language|lang)-/.test(name))?.replace(/^(?:language|lang)-/, '') ?? '';
          const source = htmlText(code);
          const image = await renderCode({ code: source, lang, meta: '' });
          value = value.slice(0, match.index) + linkedImage(image, articleUrl, source).value + value.slice(match.index + match[0].length);
        }
        // Continue through the ordinary HTML asset rewrite for any images
        // surrounding a code block in the same raw HTML node.
        node = raw(value);
      }
      // Preserve authored HTML while giving its image/file links the same
      // deployment URLs as Markdown. Never rewrite examples inside pre/code.
      if (/<(?:pre|code|kbd|samp)\b/i.test(node.value)) return node;
      let value = node.value;
      for (const match of [...value.matchAll(/<(img|a)\b[^>]*>/gi)].reverse()) {
        const attribute = match[1].toLowerCase() === 'img' ? 'src' : 'href';
        const pattern = new RegExp(`\\b${attribute}\\s*=\\s*(["'])(.*?)\\1`, 'i');
        const found = pattern.exec(match[0]);
        if (!found) continue;
        const source = found[2].replaceAll('&amp;', '&');
        const target = attribute === 'src' || attachment.test(source)
          ? await resolveAsset(source)
          : absoluteUrl(source, articleUrl);
        const tag = match[0].replace(pattern, () => `${attribute}="${escapeHtml(target)}"`);
        value = value.slice(0, match.index) + tag + value.slice(match.index + match[0].length);
      }
      return raw(value);
    }

    const url = standaloneUrl(node);
    if (url) {
      const rendered = await embed(url, node.children[0].alt);
      if (rendered) return { type: 'paragraph', children: [rendered] };
    }
    if (node.type === 'image') {
      const rendered = await embed(node.url, node.alt);
      if (rendered) return rendered;
      return raw(imageHtml({ src: await resolveAsset(node.url) }, node.alt ?? ''));
    }
    if (node.type === 'link') {
      node.url = attachment.test(node.url) ? await resolveAsset(node.url) : absoluteUrl(node.url, articleUrl);
    }
    if (!node.children) return node;

    const children = [];
    let literalDepth = 0;
    for (const child of node.children) {
      // Inline HTML code arrives as open tag, text, close tag in remark.
      if (child.type === 'html') {
        for (const tag of child.value.matchAll(/<(\/?)(?:pre|code|kbd|samp)\b[^>]*>/gi)) {
          if (!tag[0].endsWith('/>')) literalDepth = Math.max(0, literalDepth + (tag[1] ? -1 : 1));
        }
      }
      const result = literalDepth ? child : await transform(child);
      children.push(...(Array.isArray(result) ? result : [result]));
    }
    return { ...node, children };
  }

  const transformed = await transform(tree);
  const html = unified()
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeStringify, { allowDangerousHtml: true, characterReferences: { useNamedReferences: true } });
  const rendered = htmlToHast(html.stringify(await html.run(transformed)), { fragment: true });
  linkImages(rendered, articleUrl);
  return html.stringify(rendered);
}
