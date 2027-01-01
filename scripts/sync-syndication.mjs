// Refresh article backlinks at publication time. Never publish social posts,
// fetch URLs from posts or require network access while serving the site.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import matter from 'gray-matter';
import { xArchive, xShares } from './x-shares.mjs';
import { linkedinExport, linkedinShares } from './linkedin-shares.mjs';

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
    return {
        links,
        time: Date.parse(record.createdAt),
        url: `https://bsky.app/profile/swizec.com/post/${key}`,
    };
}

function articleSlug(links) {
    const articles = new Set();
    for (const href of links) {
        const url = href && URL.parse(href);
        if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
            !['swizec.com', 'www.swizec.com'].includes(url.host)) continue;
        const slug = url.pathname.match(/^\/blog\/([a-z0-9][a-z0-9_-]*)\/?$/)?.[1];
        if (slug) articles.add(slug);
    }
    if (articles.size === 1) return [...articles][0];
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

async function blueskyShares(fetchImpl, pages) {
    const endpoint = new URL('https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed');
    endpoint.search = new URLSearchParams({ actor: did, filter: 'posts_no_replies', limit: '100' });
    const candidates = [];
    for (let i = 0; i < pages; i++) {
        const response = await fetchImpl(endpoint.href, {
            redirect: 'error',
            signal: AbortSignal.timeout(pages > 1 ? 30_000 : 10_000),
        });
        if (!response.ok) throw new Error(`Bluesky returned HTTP ${response.status}`);
        const { feed, cursor } = await response.json();
        candidates.push(...feed.map(share).filter(Boolean));
        if (!cursor) break;
        endpoint.searchParams.set('cursor', cursor);
    }
    return candidates;
}

export async function syncSyndication({
    root = process.cwd(), fetchImpl = fetch, pages = 1, now = Date.now(),
    env = {}, log = console.warn, xDirectory, linkedinCsv,
} = {}) {
    if (!Number.isInteger(pages) || pages < 1 || pages > 20) throw new Error('--pages must be between 1 and 20');
    if (xDirectory === '' || linkedinCsv === '') throw new Error('Expected a local archive path');
    const directory = path.join(root, 'pages/blog');
    const file = path.join(directory, 'syndication.json');
    const index = JSON.parse(await readFile(file, 'utf8'));
    const sources = [];
    if (xDirectory || linkedinCsv) {
        // An explicit archive import always works offline, even if API
        // credentials exist in the publishing environment.
        if (xDirectory) sources.push(xArchive(xDirectory));
        if (linkedinCsv) sources.push(readFile(linkedinCsv, 'utf8').then(linkedinExport));
    } else {
        sources.push(blueskyShares(fetchImpl, pages));
        if (env.SYNDICATION_X_BEARER_TOKEN) {
            sources.push(xShares({ token: env.SYNDICATION_X_BEARER_TOKEN, fetchImpl, now }));
        }
        if (env.SYNDICATION_LINKEDIN_ACCESS_TOKEN) {
            sources.push(linkedinShares({
                accessToken: env.SYNDICATION_LINKEDIN_ACCESS_TOKEN,
                personUrn: env.LINKEDIN_PERSON_URN, version: env.LINKEDIN_VERSION, fetchImpl,
            }));
        }
    }

    // Keep existing matches on failures and let healthy providers make progress.
    const results = await Promise.allSettled(sources);
    if (results.every(r => r.status === 'rejected')) throw results[0].reason;
    let added = 0;
    for (const result of results) {
        if (result.status === 'rejected') {
            log(`Syndication source skipped: ${result.reason.message}`);
            continue;
        }
        for (const { time, url, links } of result.value) {
            const slug = articleSlug(links);
            if (!slug) continue;
            const published = await publicationTime(directory, slug);
            // Compare publication with the share itself, independently of
            // when the next article run happens to find it.
            const days = Math.floor(time / day) - Math.floor(published / day);
            if (!(published <= now && time <= now && days >= 0 && days <= 30)) continue;
            const urls = index['/blog/' + slug] ??= [];
            if (urls.includes(url)) continue;
            urls.push(url);
            urls.sort();
            added++;
        }
    }
    if (added) {
        const sorted = Object.fromEntries(Object.keys(index).sort().map(key => [key, index[key]]));
        await writeFile(file, JSON.stringify(sorted, null, 2) + '\n');
    }
    return added;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const { values } = parseArgs({ options: {
        pages: { type: 'string', default: '1' },
        'x-archive': { type: 'string' },
        'linkedin-csv': { type: 'string' },
    } });
    const added = await syncSyndication({
        env: process.env, pages: Number(values.pages),
        xDirectory: values['x-archive'], linkedinCsv: values['linkedin-csv'],
    });
    console.log(`Added ${added} syndication link(s).`);
}
