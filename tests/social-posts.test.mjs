import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { archiveSocialPosts } from '../scripts/archive-social-posts.mjs';

const tweet = 'https://twitter.com/Swizec/status/42';
const bluesky = 'https://bsky.app/profile/swizec.com/post/abc';
const html = '<blockquote><p>Hello &amp; goodbye<br>hi <a href="https://test">there</a><script>drop</script></p>Footer</blockquote>';
const ownTweet = { url: 'https://x.com/Swizec/status/42', author_url: 'https://x.com/Swizec', html };

async function fixture(t, ...blocks) {
  const dir = await mkdtemp(path.join(tmpdir(), 'social-archive-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const article = path.join(dir, 'index.mdx');
  const archive = path.join(dir, 'social-posts.json');
  await writeFile(article, blocks.join('\n\n'));
  return { article, archive };
}

test('archives only embedded author posts, as plain text with source URLs and no quoted records', async t => {
  const { article, archive } = await fixture(t,
    'https://x.com/Swizec/status/42?ref=abc', tweet, bluesky,
    'https://twitter.com/SomeoneElse/status/42',
    'https://bsky.app/profile/other.example/post/test',
    '```\nhttps://twitter.com/Swizec/status/43\n```',
    'Click [this link](https://twitter.com/Swizec/status/44).',
  );
  const uri = 'at://did:plc:abc/app.bsky.feed.post/abc';
  const post = {
    uri, cid: 'abc', author: { handle: 'swizec.com', did: 'did:plc:abc' },
    record: { text: 'Just the author' }, embed: { record: { text: 'someone else' } },
  };
  const requests = [];
  const fetchImpl = async (endpoint, { signal }) => {
    requests.push([endpoint.hostname, signal.aborted]);
    return Response.json(endpoint.hostname === 'publish.x.com' ? ownTweet : { thread: { post } });
  };
  await archiveSocialPosts(article, { fetchImpl, log() {} });
  assert.deepEqual(requests, [['publish.x.com', false], ['public.api.bsky.app', false]]);
  const json = await readFile(archive, 'utf8');
  assert.deepEqual(JSON.parse(json), {
    [tweet]: { text: 'Hello & goodbye\nhi there' },
    [bluesky]: { text: 'Just the author', uri, cid: 'abc' },
  });
  await archiveSocialPosts(article, { fetchImpl, log() {} });
  assert.equal(requests.length, 2);
  assert.equal(await readFile(archive, 'utf8'), json);
});

test('refuses mismatched author metadata and unpublished posts', async t => {
  const { article, archive } = await fixture(t, tweet, bluesky);
  const warnings = [];
  await archiveSocialPosts(article, {
    fetchImpl: async endpoint => Response.json(endpoint.hostname === 'publish.x.com'
      ? { ...ownTweet, author_url: 'https://x.com/SomebodyElse' }
      : { thread: { notFound: true } }),
    log: line => warnings.push(line),
  });
  assert.equal(warnings.length, 2);
  await assert.rejects(readFile(archive), { code: 'ENOENT' });
});

test('keeps successful captures when one service is down and preserves existing archives', async t => {
  const { article, archive } = await fixture(t, bluesky, tweet);
  const saved = { 'https://twitter.com/Swizec/status/1': { text: 'Earlier copy' } };
  await writeFile(archive, JSON.stringify(saved));
  const warnings = [];
  await archiveSocialPosts(article, {
    async fetchImpl(endpoint) {
      if (endpoint.hostname === 'public.api.bsky.app') throw new Error('service unavailable');
      return Response.json(ownTweet);
    },
    log: line => warnings.push(line),
  });
  assert.match(warnings[0], /service unavailable/);
  assert.deepEqual(JSON.parse(await readFile(archive, 'utf8')), {
    ...saved, [tweet]: { text: 'Hello & goodbye\nhi there' },
  });
});
