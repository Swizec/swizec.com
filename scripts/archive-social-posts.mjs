// Optional publishing step. Store only Swizec's own public embed text alongside
// the article. Compiling or reading the site never writes to the archive.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { defineHastPlugin, htmlToHast, mdxToJs } from 'satteri';
import { satteriEmbeds } from '../mdx-plugins/satteri-embeds.mjs';
import { satteriNewsletterCleanup } from '../mdx-plugins/satteri-newsletter-cleanup.mjs';

const tweet = /^https:\/\/(?:twitter|x)\.com\/Swizec\/status\/(\d+)$/i;
const bluesky = /^https:\/\/bsky\.app\/profile\/swizec\.com\/post\/([a-z0-9]+)$/i;

// Inspect the same embed nodes as the article renderer. Skip inline links,
// sample code, third-party accounts, and MDX expressions.
async function ownEmbeds(source, file) {
  const urls = new Set();
  const visitor = {
    filter: ['TweetEmbed', 'BlueskyEmbed'],
    visit(node) {
      const url = node.attributes.find(attr => attr.name === 'url')?.value;
      if (typeof url === 'string' && (tweet.test(url) || bluesky.test(url))) urls.add(url);
    },
  };
  await mdxToJs(source, {
    features: { gfm: true, frontmatter: true },
    fileURL: pathToFileURL(file),
    mdastPlugins: [satteriNewsletterCleanup, satteriEmbeds()],
    hastPlugins: [defineHastPlugin({
      name: 'collect-own-embeds',
      mdxJsxTextElement: visitor,
      mdxJsxFlowElement: visitor,
    })],
  });
  return urls;
}

function tweetText(html) {
  const root = htmlToHast(html, { position: false });
  const child = (node, tag) => node?.children?.find(item => item.tagName === tag);
  const quote = child(child(child(root, 'html'), 'body'), 'blockquote');
  function plain(node) {
    if (node.type === 'text') return node.value;
    if (node.tagName === 'br') return '\n';
    if (!['p', 'a', 'span'].includes(node.tagName)) return '';
    return node.children.map(plain).join('');
  }
  const paragraph = child(quote, 'p');
  return paragraph && plain(paragraph).trim();
}

async function snapshot(url, fetchImpl, signal) {
  const id = tweet.exec(url)?.[1];
  const endpoint = new URL(id
    ? 'https://publish.x.com/oembed'
    : 'https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread');
  const key = bluesky.exec(url)?.[1];
  endpoint.search = new URLSearchParams(id
    ? { url, omit_script: 'true', dnt: 'true' }
    : { uri: `at://swizec.com/app.bsky.feed.post/${key}`, depth: '0', parentHeight: '0' });
  const response = await fetchImpl(endpoint, { signal, redirect: 'error' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();

  // X accepts arbitrary handles in a status URL. Verify the actual author
  // and post ID from the provider, even for URLs that look like ours.
  if (id) {
    if (!/^https:\/\/(?:twitter|x)\.com\/Swizec\/?$/i.test(data.author_url) ||
        tweet.exec(data.url)?.[1] !== id || typeof data.html !== 'string') return;
    const text = tweetText(data.html);
    if (text) return { text };
  } else {
    const post = data.thread?.post;
    if (post?.author?.handle !== 'swizec.com' || !post.author.did ||
        post.uri !== `at://${post.author.did}/app.bsky.feed.post/${key}` ||
        typeof post.cid !== 'string' || typeof post.record?.text !== 'string') return;
    const text = post.record.text.trim();
    if (text) return { text, uri: post.uri, cid: post.cid };
  }
}

export async function archiveSocialPosts(article, { fetchImpl = fetch, log = console.log } = {}) {
  const urls = await ownEmbeds(await readFile(article, 'utf8'), article);
  if (!urls.size) return;
  const file = path.join(path.dirname(article), 'social-posts.json');
  let posts = {};
  try {
    posts = JSON.parse(await readFile(file, 'utf8'));
    if (!posts || typeof posts !== 'object' || Array.isArray(posts)) throw new Error(`Invalid ${file}`);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  // A single shared deadline bounds the delay even on embed-heavy posts.
  const signal = AbortSignal.timeout(8_000);
  let added = 0;
  for (const url of urls) {
    if (Object.hasOwn(posts, url)) continue;
    try {
      signal.throwIfAborted();
      const post = await snapshot(url, fetchImpl, signal);
      if (!post) throw new Error('no verified author text');
      posts[url] = post;
      added++;
    } catch (error) {
      log(`⚠ Could not save ${url}: ${error.message}`);
    }
  }
  if (added) {
    await writeFile(file, JSON.stringify(posts, null, 2) + '\n');
    log(`Saved ${added} social post(s) in ${file}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3 || !/[/\\]index\.mdx?$/.test(process.argv[2])) {
    throw new Error('Usage: node scripts/archive-social-posts.mjs pages/blog/<slug>/index.mdx');
  }
  await archiveSocialPosts(process.argv[2]);
}
