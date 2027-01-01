// Article citations are compiled into ordinary links, so their text and
// numbered markers still work before hydration. The route uses the exported
// metadata for both the desktop reference well and the article's source list.
import { defineHastPlugin } from 'satteri';
import { esm } from './helpers.mjs';

const NON_PROSE = new Set([
  'aside', 'nav', 'figure', 'figcaption', 'pre', 'script', 'style',
  'button', 'form', 'svg', 'canvas', 'iframe', 'video', 'audio', 'picture', 'img',
]);

function nameOf(node) {
  return node.type === 'element' ? node.tagName : node.name;
}

function jsx(node) {
  return node.type === 'mdxJsxTextElement' || node.type === 'mdxJsxFlowElement';
}

function property(node, key) {
  if (!jsx(node)) return node.properties?.[key];
  return node.attributes.find((attribute) => attribute.name === key)?.value;
}

function classNames(node) {
  const value = property(node, 'className');
  return Array.isArray(value) ? value : typeof value === 'string' ? value.split(/\s+/) : [];
}

function nonProse(node) {
  const name = nameOf(node);
  return NON_PROSE.has(name)
    // Custom MDX components own their UI and should not get citations.
    || (jsx(node) && name != null && !/^[a-z][a-z0-9]*$/.test(name))
    || classNames(node).some((name) => /^(?:swizec-embed|content-image-link|twitter-tweet|bluesky-embed|button)$/.test(name));
}

function containsNonProse(node) {
  return nonProse(node)
    || node.type === 'mdxTextExpression'
    || node.type === 'mdxFlowExpression'
    || (node.children ?? []).some(containsNonProse);
}

function sourceUrl(href, baseUrl) {
  if (typeof href !== 'string' || !href.trim() || href.trim().startsWith('#')) return;
  try {
    const url = new URL(href, baseUrl);
    if (!['http:', 'https:'].includes(url.protocol)) return;
    return url.href;
  } catch {
    return;
  }
}

function element(tagName, className, children) {
  return { type: 'element', tagName, properties: { className }, children };
}

export function satteriArticleReferences(onReferences) {
  return ({ fileURL }) => {
    // Compile-time scoping keeps standalone pages, RSS, and newsletters intact.
    const articlePath = fileURL?.pathname.match(/\/pages\/(blog\/.+)\.mdx?$/)?.[1];
    if (!articlePath) return;

    const baseUrl = `https://swizec.com/${articlePath.replace(/\/index$/, '')}/`;
    const references = [];
    const citations = [];
    const byUrl = new Map();

    function visit(node, ctx) {
      const href = property(node, 'href');
      const url = sourceUrl(href, baseUrl);
      if (!url || containsNonProse(node)) return;
      for (let parent = ctx.parent(node); parent; parent = ctx.parent(parent)) {
        if (nonProse(parent)) return;
      }
      // Leave spreads and JSX expressions intact. Only static attributes
      // can be converted to ordinary anchor properties.
      if (jsx(node) && node.attributes.some((attribute) =>
        attribute.type !== 'mdxJsxAttribute'
        || (attribute.value != null && typeof attribute.value !== 'string')
      )) return;

      const text = ctx.textContent(node).replace(/\s+/g, ' ').trim();
      if (!text) return;
      const explicitTitle = property(node, 'title');
      const title = typeof explicitTitle === 'string' && explicitTitle.trim()
        ? explicitTitle.replace(/\s+/g, ' ').trim()
        : text;

      let reference = byUrl.get(url);
      if (!reference) {
        reference = { number: references.length + 1, href, title };
        references.push(reference);
        byUrl.set(url, reference);
      }
      // The sidebar needs every occurrence, the footer only unique sources.
      citations.push(reference.number);

      const children = [
        element('span', 'article-reference-text', [...node.children]),
        element('sup', 'article-reference-marker', [{ type: 'text', value: `[${reference.number}]` }]),
      ];
      const classes = [...classNames(node), 'article-reference-link'].filter(Boolean).join(' ');

      // Satteri only routes HAST elements through the MDX component map.
      // Normalize explicit <a> tags so they use the same link as Markdown.
      const properties = jsx(node)
        ? Object.fromEntries(node.attributes.map(({ name, value }) => [name, value ?? true]))
        : node.properties;
      return {
        type: 'element',
        tagName: 'a',
        properties: { ...properties, className: classes, 'data-reference-number': reference.number },
        children,
      };
    }

    return defineHastPlugin({
      name: 'swizec-article-references',
      element: { filter: ['a'], visit },
      mdxJsxTextElement: { filter: ['a'], visit },
      mdxJsxFlowElement: { filter: ['a'], visit },
      after(root, ctx) {
        // The content index only needs the reference data, not a rendered page.
        if (onReferences) return onReferences(references);
        ctx.appendChild(root, esm(`export const articleReferences = ${JSON.stringify(references)};`));
        ctx.appendChild(root, esm(`export const articleCitations = ${JSON.stringify(citations)};`));
      },
    });
  };
}
