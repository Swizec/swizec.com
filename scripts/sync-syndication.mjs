// Discover Swizec's published shares without an account token. Never publish,
// fetch URLs from the feed, or depend on Bluesky while serving the site.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import matter from 'gray-matter';

const did = 'did:plc:n4a3xmmqu4adsids6osixlxk';
const postPrefix = `at://${did}/app.bsky.feed.post/`;
const day = 86_400_000;

function share(row) {
    const { post, reason } = row;
    const record = post?.record;
    if (reason || record?.reply || post?.author?.did !== did || !post.uri?.startsWith(postPrefix)) return;
    const key = post.uri.slice(postPrefix.length);
    if (!/^[a-z0-9]+$/.test(key) || record?.$type !== 'app.bsky.feed.post') return;

    // The displayed text often truncates URLs to "swizec.com/blog/...".
    // Only use the destinations attached to this post, never a quoted post.
    const links = [record.embed?.external?.uri, record.embed?.media?.external?.uri];
    for (const facet of record.facets ?? []) {
        for (const feature of facet.features ?? []) {
            if (feature.$type === 'app.bsky.richtext.facet#link') links.push(feature.uri);
        }
    }
    const articles = new Set();
    for (const href of links) {
        const url = href && URL.parse(href);
        if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
            !['swizec.com', 'www.swizec.com'].includes(url.host)) continue;
        const slug = url.pathname.match(/^\/blog\/([a-z0-9][a-z0-9_-]*)\/?$/)?.[1];
        if (slug) articles.add(slug);
    }
    if (articles.size !== 1) return;
    return {
        slug: [...articles][0],
        time: Date.parse(record.createdAt),
        url: `https://bsky.app/profile/swizec.com/post/${key}`,
    };
}

async function publicationTime(directory, slug) {
    for (const name of ['index.mdx', 'index.md']) {
        try {
            const { data } = matter(await readFile(path.join(directory, slug, name), 'utf8'));
            return Date.parse(data.published);
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
        }
    }
}

export async function syncSyndication({ root = process.cwd(), fetchImpl = fetch, pages = 1, now = Date.now() } = {}) {
    if (!Number.isInteger(pages) || pages < 1 || pages > 20) throw new Error('--pages must be between 1 and 20');
    const directory = path.join(root, 'pages/blog');
    const file = path.join(directory, 'syndication.json');
    const index = JSON.parse(await readFile(file, 'utf8'));
    const endpoint = new URL('https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed');
    endpoint.search = new URLSearchParams({ actor: did, filter: 'posts_no_replies', limit: '100' });
    let added = 0;
    for (let i = 0; i < pages; i++) {
        const response = await fetchImpl(endpoint.href, {
            redirect: 'error',
            signal: AbortSignal.timeout(pages > 1 ? 30_000 : 10_000),
        });
        if (!response.ok) throw new Error(`Bluesky returned HTTP ${response.status}`);
        const { feed, cursor } = await response.json();
        for (const row of feed) {
            const match = share(row);
            if (!match) continue;
            const { slug, time, url } = match;
            const published = await publicationTime(directory, slug);
            // A retrospective link months later isn't a syndicated copy.
            const days = Math.floor(time / day) - Math.floor(published / day);
            if (!(published <= now && time <= now && days >= 0 && days <= 2)) continue;
            const urls = index['/blog/' + slug] ??= [];
            if (urls.includes(url)) continue;
            urls.push(url);
            urls.sort();
            added++;
        }
        if (!cursor) break;
        endpoint.searchParams.set('cursor', cursor);
    }
    // Keep older discoveries when they fall off the feed. A failed page
    // leaves the previous index intact.
    if (added) {
        const sorted = Object.fromEntries(Object.keys(index).sort().map(key => [key, index[key]]));
        await writeFile(file, JSON.stringify(sorted, null, 2) + '\n');
    }
    return added;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const { values } = parseArgs({ options: { pages: { type: 'string', default: '1' } } });
    console.log(`Added ${await syncSyndication({ pages: Number(values.pages) })} Bluesky link(s).`);
}
