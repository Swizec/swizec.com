import { SITE_URL } from './structured-data.ts';
import { redirectDestination, redirectKey, siteRedirects } from './site-redirects.ts';

type Article = {
    _meta: { path: string };
    title: string;
    published?: string;
    redirect_from?: readonly string[];
    articleReferences: readonly { href: string }[];
};

type Citation = { path: string; title: string; published: string };
const HOSTS = new Set(['swizec.com', 'www.swizec.com']);

function localPath(href: string, base: string, aliases: Map<string, string>): string | undefined {
    try {
        let url = new URL(href, base);
        const visited = new Set<string>();
        while (HOSTS.has(url.hostname) && !url.port && /^https?:$/.test(url.protocol)) {
            const path = redirectKey(url.pathname);
            if (visited.has(path)) return;
            const next = redirectDestination(url, aliases);
            if (!next) return path.replace(/\/index$/, '');
            visited.add(path);
            url = next;
        }
    } catch {
        return;
    }
}

// The collection provides UTC ISO dates and the article renderer's unique
// prose links. Only keep the small set of fields the server needs to display.
export function indexLaterCitations(pages: readonly Article[], redirects = '') {
    const articles = new Map<string, Citation>();
    const aliases = siteRedirects(redirects, pages);
    const citations = new Map<string, Citation[]>();

    for (const { _meta, title, published } of pages) {
        if (!published || !_meta.path.startsWith('blog/')) continue;
        const path = '/' + _meta.path.replace(/\/index$/, '');
        articles.set(path, { path, title, published });
    }

    for (const { _meta, articleReferences } of pages) {
        const source = articles.get('/' + _meta.path.replace(/\/index$/, ''));
        if (!source) continue;
        const seen = new Set<string>();
        for (const { href } of articleReferences) {
            const path = localPath(href, `${SITE_URL}${source.path}/`, aliases);
            if (!path) continue;
            const target = articles.get(path);
            // Strict ordering excludes self-links and equal publication dates.
            if (!target || target.published >= source.published || seen.has(target.path)) continue;
            seen.add(target.path);
            const list = citations.get(target.path) ?? [];
            list.push(source);
            citations.set(target.path, list);
        }
    }
    for (const list of citations.values()) {
        list.sort((a, b) => b.published.localeCompare(a.published) || a.path.localeCompare(b.path));
    }
    return citations;
}

export function laterPosts(index: Map<string, Citation[]>, articleUrl: string, now = new Date()) {
    const cutoff = now.toISOString();
    const posts = index.get(articleUrl.replace(/\/$/, '')) ?? [];
    // A few WordPress imports have separate URLs for two copies of one post.
    const seen = new Set<string>();
    return posts.filter(post => {
        const key = post.published + post.title;
        if (post.published > cutoff || seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}
