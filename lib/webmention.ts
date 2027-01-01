import { guardedFetch, readBodyAsText } from 'guarded-fetch';
import { parse, type DefaultTreeAdapterTypes as Tree } from 'parse5';
import { redirectDestination, redirectKey, siteRedirects } from './site-redirects.ts';
import { SITE_URL } from './structured-data.ts';

const isLocal = (url: URL) => ['swizec.com', 'www.swizec.com'].includes(url.hostname);
const standardHttp = (url: URL) =>
    ['https:', 'http:'].includes(url.protocol) && !url.port && !url.username && !url.password;

type Page = { _meta: { path: string }; published?: string; redirect_from?: string[] };
type Target = (url: URL) => string | undefined;

// Treat legacy redirects, slash variants, fragments and tracking parameters
// as one article. Never fetch the target supplied by the sender.
export function articleTargets(pages: readonly Page[], rules: string): Target {
    const redirects = siteRedirects(rules, pages);
    const articles = new Map<string, number>();
    for (const page of pages) {
        if (page.published && page._meta.path.startsWith('blog/')) {
            articles.set('/' + page._meta.path.replace(/\/index$/, ''), Date.parse(page.published));
        }
    }
    return url => {
        for (let hop = 0; hop <= 4 && standardHttp(url) && isLocal(url); hop++) {
            const dest = redirectDestination(url, redirects);
            if (dest) {
                url = dest;
                continue;
            }
            const path = redirectKey(url.pathname);
            const published = articles.get(path);
            if (published !== undefined && published <= Date.now()) return new URL(path, SITE_URL).href;
            break;
        }
    };
}

function externalSource(value: string, base?: URL) {
    const url = URL.parse(value, base);
    if (!url || !standardHttp(url) || isLocal(url) || !url.hostname.includes('.') || url.href.length > 4096) return;
    url.hash = '';
    return url;
}

function citesArticle(html: string, page: URL, target: string, canonical: Target) {
    // Match actual hyperlinks. Text, commented markup and scripts are not
    // citations. Use an iterative traversal for deeply nested documents.
    const pending: Tree.Node[] = [parse(html)];
    const links: string[] = [];
    let base: URL | undefined;
    while (pending.length) {
        const node = pending.pop()!;
        if ('tagName' in node) {
            const href = node.attrs.find(a => a.name === 'href')?.value;
            if (href && node.tagName === 'base') base ??= URL.parse(href, page) ?? undefined;
            if (href && ['a', 'area', 'link'].includes(node.tagName)) links.push(href);
        }
        if ('childNodes' in node) {
            for (let i = node.childNodes.length - 1; i >= 0; i--) pending.push(node.childNodes[i]);
        }
    }
    return links.some(href => {
        const url = URL.parse(href, base ?? page);
        return url && canonical(url) === target;
    });
}

// A failed fetch, oversized response, or unsupported representation tells us
// nothing about an earlier verified mention. Only remove it on 410 or an
// intact HTML page that no longer links back.
export async function verifyMention(
    source: URL, target: string, canonical: Target, fetch?: typeof globalThis.fetch,
): Promise<boolean | undefined> {
    const deadlineAt = Date.now() + 5000;
    const signal = AbortSignal.timeout(5000);
    let url = externalSource(source.href);
    for (let hop = 0; url && hop <= 3; hop++) {
        const response = await guardedFetch(url, {
            fetch, signal, redirect: 'manual', opaqueErrors: true,
            headers: {
                'User-Agent': 'SwizecWebmention/1.0 (+https://swizec.com)',
                Accept: 'text/html', 'Accept-Encoding': 'identity',
            },
        });
        if (response.status === 200 && /^text\/html(?:;|$)/i.test(response.headers.get('content-type') ?? '')) {
            const html = await readBodyAsText(response, { maxResponseBytes: 512 * 1024, deadlineAt });
            return citesArticle(html, url, target, canonical);
        }
        await response.body?.cancel();
        if (response.status === 410) return false;
        const location = response.headers.get('location');
        if (![301, 302, 303, 307, 308].includes(response.status) || !location) return;
        url = externalSource(location, url);
    }
}

interface Receiver {
    canonical: Target;
    allow: () => Promise<boolean>;
    record: (source: string, target: string, active: boolean) => Promise<void>;
    waitUntil: (job: Promise<void>) => void;
    fetch?: typeof globalThis.fetch;
}

export async function receiveMention(request: Request, receiver: Receiver): Promise<Response> {
    const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (type !== 'application/x-www-form-urlencoded') return new Response(null, { status: 415 });
    const limit = 16 * 1024;
    if (Number(request.headers.get('content-length')) > limit) return new Response(null, { status: 413 });

    let form: URLSearchParams;
    try {
        form = new URLSearchParams(await readBodyAsText(new Response(request.body), {
            maxResponseBytes: limit, deadlineAt: Date.now() + 3000,
        }));
    } catch {
        return new Response(null, { status: 413 });
    }
    const source = externalSource(form.get('source') ?? '');
    const requested = URL.parse(form.get('target') ?? '');
    const target = requested && receiver.canonical(requested);
    if (!source || !target || form.getAll('source').length !== 1 || form.getAll('target').length !== 1) {
        return new Response('Expected an external source and a published article.', { status: 400 });
    }
    try {
        if (!await receiver.allow()) return new Response(null, { status: 429, headers: { 'Retry-After': '600' } });
    } catch {
        return new Response(null, { status: 503 });
    }

    // Only the verifier contacts the remote page. Never return fetched data,
    // error details or the eventual outcome to the anonymous submitter.
    receiver.waitUntil(verifyMention(source, target, receiver.canonical, receiver.fetch)
        .then(active => active === undefined ? undefined : receiver.record(source.href, target, active))
        .catch(() => { console.warn('Webmention could not be verified or recorded'); }));
    return new Response('Accepted for verification.', { status: 202 });
}
