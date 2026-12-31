import type { ArchivedVersion } from './archived-links.ts';
import { guardedFetch } from 'guarded-fetch';
import { decodeHTML } from 'entities';
import { extractPdfReferenceTitle } from './pdf-reference-title.ts';

export type ArticleReference = { number: number; href: string; title: string; archive?: ArchivedVersion };
type SourcePage = {
    title: string;
    _meta: { path: string };
    redirect_from?: string[];
};

const SITE_URL = 'https://swizec.com';
const MAX_RESPONSE_BYTES = 256 * 1024;
const MAX_PDF_BYTES = 4 * 1024 * 1024;
const MAX_ARTICLE_SOURCES = 60;

function sourceUrl(href: string, articleUrl: string): URL | undefined {
    try {
        const url = new URL(href, new URL(articleUrl, SITE_URL));
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return;
        if (url.port && url.port !== '80' && url.port !== '443') return;
        if (!/[.:]/.test(url.hostname) || /\.(?:test|invalid)\.?$/i.test(url.hostname)) return;
        return url;
    } catch {
        return;
    }
}

function localPath(url: URL): string | undefined {
    if (!['swizec.com', 'www.swizec.com'].includes(url.hostname.toLowerCase())) return;
    try {
        return decodeURIComponent(url.pathname).replace(/\/+$/, '').replace(/\/index$/, '') || '/';
    } catch {
        return;
    }
}

// Internal source titles are available without any I/O. Keep this separate
// so the article and its initial reference list can render immediately.
export function resolveLocalReferenceTitles(
    references: ArticleReference[],
    articleUrl: string,
    pages: readonly SourcePage[],
): ArticleReference[] {
    const titles = new Map<string, string>();
    for (const page of pages) {
        const canonical = sourceUrl(`/${page._meta.path}`, '/');
        if (canonical) titles.set(localPath(canonical)!, page.title);
        for (const redirect of page.redirect_from ?? []) {
            const url = sourceUrl(redirect, '/');
            const path = url && localPath(url);
            if (path) titles.set(path, page.title);
        }
    }
    return references.map((reference) => {
        const url = sourceUrl(reference.href, articleUrl);
        const path = url && localPath(url);
        const title = path && titles.get(path);
        return title ? { ...reference, title } : reference;
    });
}

function cleanTitle(value: string): string | undefined {
    const title = decodeHTML(value).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
    // Reject generic bot challenges so they don't replace useful authored text.
    if (!title || /^(just a moment|access denied|attention required|security checkpoint|not found|404)(?:[.!\s…|:-]|$)/i.test(title)) return;
    return title.slice(0, 300);
}

export function extractSourceTitle(html: string): string | undefined {
    // Restrict metadata to the head and ignore comments/scripts containing
    // markup examples. Values become React text, never executable markup.
    const head = html.split(/<\/head\s*>|<body[\s>]/i)[0]
        .replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '');
    for (const match of head.matchAll(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)) {
        const attrs: Record<string, string> = {};
        for (const attr of match[0].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
            attrs[attr[1].toLowerCase()] = attr[2] ?? attr[3] ?? attr[4];
        }
        if ((attrs.property ?? attrs.name)?.toLowerCase() === 'og:title') {
            const title = cleanTitle(attrs.content ?? '');
            if (title) return title;
        }
    }
    const title = head.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1];
    return title ? cleanTitle(title) : undefined;
}

async function readSourceTitleResponse(response: Response, url: URL, signal: AbortSignal) {
    const contentType = response.headers.get('content-type') ?? '';
    const isPdf = /^application\/(?:pdf|x-pdf)\b/i.test(contentType)
        || (/^application\/octet-stream\b/i.test(contentType) && /\.pdf$/i.test(url.pathname));
    const isHtml = /^(?:text\/html|application\/xhtml\+xml)\b/i.test(contentType);
    if (!response.ok || !response.body || signal.aborted || (!isPdf && !isHtml)
        || (isPdf && Number(response.headers.get('content-length')) > MAX_PDF_BYTES)) {
        await response.body?.cancel();
        return;
    }

    // Leaving the stream early cancels the download. PDFs need the whole
    // document, but an HTML title only needs the head, even on a huge page.
    let bytes = 0;
    if (isPdf) {
        const chunks: Uint8Array[] = [];
        for await (const chunk of response.body) {
            bytes += chunk.byteLength;
            if (bytes > MAX_PDF_BYTES) return;
            chunks.push(chunk);
        }
        return extractPdfReferenceTitle(new Uint8Array(Buffer.concat(chunks)), signal);
    }

    const decoder = new TextDecoder();
    let html = '';
    for await (const chunk of response.body) {
        html += decoder.decode(chunk.subarray(0, MAX_RESPONSE_BYTES - bytes), { stream: true });
        bytes += chunk.byteLength;
        if (bytes >= MAX_RESPONSE_BYTES || /<\/head\s*>/i.test(html)) break;
    }
    return extractSourceTitle(html + decoder.decode());
}

async function fetchSourceTitle(url: URL, signal: AbortSignal, fetch?: typeof globalThis.fetch) {
    // Apply the site's port and credential policy to each redirect. The
    // library checks DNS and the connection address on every request.
    for (let hop = 0; hop <= 3; hop++) {
        const response = await guardedFetch(url, {
            signal,
            fetch,
            redirect: 'manual',
            headers: {
                Accept: 'text/html,application/xhtml+xml,application/pdf',
                'Accept-Encoding': 'identity',
                'User-Agent': 'SwizecSourceReferences/1.0 (+https://swizec.com)',
            },
        });
        if (![301, 302, 303, 307, 308].includes(response.status)) {
            return readSourceTitleResponse(response, url, signal);
        }
        await response.body?.cancel();
        const location = response.headers.get('location');
        const next = location && sourceUrl(location, url.href);
        if (!next) return;
        url = next;
    }
}

type ResolverOptions = {
    fetch?: typeof globalThis.fetch;
    loadTitle?: (url: URL, signal: AbortSignal) => Promise<string | undefined>;
    timeoutMs?: number;
    pdfTimeoutMs?: number;
    budgetMs?: number;
};

// One resolver instance is shared by requests, bounding concurrency and
// memory across articles. Failures are cached briefly; successful metadata
// lasts a day. In-flight promises coalesce repeated sources across pages.
export function createReferenceTitleResolver({
    fetch,
    loadTitle = (url, signal) => fetchSourceTitle(url, signal, fetch),
    timeoutMs = 2000,
    pdfTimeoutMs = 5000,
    budgetMs,
}: ResolverOptions = {}) {
    const cache = new Map<string, { expires: number; title: Promise<string | undefined> }>();
    const queue: (() => void)[] = [];
    let active = 0;

    async function cachedTitle(url: URL, deadline: number): Promise<string | undefined> {
        url.hash = '';
        const key = url.href;
        const cached = cache.get(key);
        if (cached && cached.expires > Date.now()) return cached.title;
        const title = (async () => {
            if (active >= 4) await new Promise<void>((resolve) => queue.push(resolve));
            active++;
            try {
                const sourceTimeout = /\.pdf$/i.test(url.pathname) ? pdfTimeoutMs : timeoutMs;
                const time = Math.min(sourceTimeout, deadline - Date.now());
                if (time <= 0) return;
                const signal = AbortSignal.timeout(time);
                // The article deadline also covers parsing and custom title loaders.
                return await Promise.race([
                    loadTitle(url, signal).catch(() => undefined),
                    new Promise<undefined>((resolve) => signal.addEventListener('abort', () => resolve(undefined), { once: true })),
                ]);
            } finally {
                active--;
                queue.shift()?.();
            }
        })();
        cache.set(key, { title, expires: Date.now() + 60_000 });
        if (cache.size > 2000) cache.delete(cache.keys().next().value!);
        const result = await title;
        cache.set(key, { title: Promise.resolve(result), expires: Date.now() + (result ? 86_400_000 : 600_000) });
        return result;
    }

    return async function resolveReferenceTitles(
        references: ArticleReference[],
        articleUrl: string,
        { pages = [] }: { pages?: readonly SourcePage[] } = {},
    ): Promise<ArticleReference[]> {
        const local = resolveLocalReferenceTitles(references, articleUrl, pages);
        // Complete PDFs take longer than an HTML head. The article shell
        // already renders while these bounded source lookups stream in.
        const hasPdf = local.some(({ href }) => /\.pdf$/i.test(sourceUrl(href, articleUrl)?.pathname ?? ''));
        const deadline = Date.now() + (budgetMs ?? (hasPdf ? 10_000 : 6000));
        let externalCount = 0;
        return Promise.all(local.map(async (reference) => {
            const url = sourceUrl(reference.href, articleUrl);
            // Local article titles come from the content index. PDF files
            // have no page record, so enrich them like external documents.
            if (!url || (localPath(url) !== undefined && !/\.pdf$/i.test(url.pathname)) ||
                externalCount++ >= MAX_ARTICLE_SOURCES) return reference;
            const title = await cachedTitle(url, deadline);
            return title ? { ...reference, title } : reference;
        }));
    };
}

export const resolveReferenceTitles = createReferenceTitleResolver();
