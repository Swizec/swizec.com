import { lookup } from 'node:dns/promises';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { StringDecoder } from 'node:string_decoder';
import { decodeHTML } from 'entities';
import { extractPdfReferenceTitle } from './pdf-reference-title.ts';

export type ArticleReference = { number: number; href: string; title: string };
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

// These sources come from authored articles, but redirects and DNS still
// need checking. Requests pin a validated IPv4 address; IPv6-only hosts
// safely retain the authored title rather than broadening network access.
export function isPublicSourceAddress(address: string): boolean {
    if (isIP(address) !== 4) return false;
    const [a, b, c] = address.split('.').map(Number);
    return !(
        a === 0 || a === 10 || a === 127 || a >= 224 ||
        (a === 100 && b >= 64 && b <= 127) ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        (a === 192 && b === 0 && (c === 0 || c === 2)) ||
        (a === 198 && (b === 18 || b === 19)) ||
        (a === 198 && b === 51 && c === 100) ||
        (a === 203 && b === 0 && c === 113)
    );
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

async function publicAddress(url: URL): Promise<string | undefined> {
    const hostname = url.hostname.toLowerCase();
    if (!hostname.includes('.') || /\.(?:localhost|local|internal|test|invalid)$/.test(hostname)) return;
    if (isIP(hostname)) return isPublicSourceAddress(hostname) ? hostname : undefined;
    const addresses = await lookup(hostname, { all: true, family: 4 });
    // Reject mixed public/private DNS answers as well as private literals.
    return addresses.length && addresses.every(({ address }) => isPublicSourceAddress(address))
        ? addresses[0].address : undefined;
}

// PDF metadata can live at the end of the file or in compressed objects, so
// read a bounded complete document instead of scanning its first few bytes.
export function readSourceTitleResponse(
    response: IncomingMessage,
    url: URL,
    signal: AbortSignal,
): Promise<string | undefined> {
    const contentType = response.headers['content-type'] ?? '';
    const isPdf = /^application\/(?:pdf|x-pdf)\b/i.test(contentType)
        || (/^application\/octet-stream\b/i.test(contentType) && /\.pdf$/i.test(url.pathname));
    if (signal.aborted || (response.statusCode ?? 500) >= 400 ||
        (!isPdf && !/^text\/html\b|^application\/xhtml\+xml\b/i.test(contentType)) ||
        (isPdf && Number(response.headers['content-length']) > MAX_PDF_BYTES)) {
        response.destroy();
        return Promise.resolve(undefined);
    }

    return new Promise((resolve) => {
        const decoder = new StringDecoder('utf8');
        const chunks: Uint8Array[] = [];
        let html = '';
        let bytes = 0;
        let settled = false;
        const finish = (title?: string) => {
            if (settled) return;
            settled = true;
            signal.removeEventListener('abort', abort);
            resolve(title);
        };
        const abort = () => { finish(); response.destroy(); };
        signal.addEventListener('abort', abort, { once: true });
        response.on('data', (chunk: Buffer) => {
            if (settled) return;
            if (isPdf) {
                bytes += chunk.length;
                if (bytes > MAX_PDF_BYTES) { abort(); return; }
                chunks.push(new Uint8Array(chunk));
                return;
            }
            const remaining = MAX_RESPONSE_BYTES - bytes;
            html += decoder.write(chunk.subarray(0, remaining));
            bytes += Math.min(chunk.length, remaining);
            if (bytes >= MAX_RESPONSE_BYTES || /<\/head\s*>/i.test(html)) {
                finish(extractSourceTitle(html));
                response.destroy();
            }
        });
        response.on('end', () => {
            if (settled) return;
            if (isPdf) {
                void extractPdfReferenceTitle(new Uint8Array(Buffer.concat(chunks)), signal)
                    .then((title) => finish(signal.aborted ? undefined : title), () => finish());
            } else {
                finish(extractSourceTitle(html + decoder.end()));
            }
        });
        response.on('aborted', () => finish());
        response.on('error', () => finish());
    });
}

async function fetchSourceTitle(url: URL, signal: AbortSignal, redirects = 0): Promise<string | undefined> {
    if (signal.aborted || redirects > 3 || !sourceUrl(url.href, '/')) return;
    const address = await publicAddress(url);
    if (!address || signal.aborted) return;

    return new Promise((resolve) => {
        const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
        // Connect to the checked address while keeping the original host for
        // HTTP virtual hosting and TLS certificate validation/SNI.
        const pinned = new URL(url.href);
        pinned.hostname = address;
        const options = {
            signal,
            servername: url.hostname,
            headers: {
                Host: url.host,
                Accept: 'text/html,application/xhtml+xml,application/pdf',
                'Accept-Encoding': 'identity',
                'User-Agent': 'SwizecSourceReferences/1.0 (+https://swizec.com)',
            },
        };
        const req = request(pinned, options, (response) => {
            if ([301, 302, 303, 307, 308].includes(response.statusCode ?? 0)) {
                response.destroy();
                const next = response.headers.location && sourceUrl(response.headers.location, url.href);
                resolve(next ? fetchSourceTitle(next, signal, redirects + 1).catch(() => undefined) : undefined);
                return;
            }
            resolve(readSourceTitleResponse(response, url, signal));
        });
        req.on('error', () => resolve(undefined));
        req.end();
    });
}

type ResolverOptions = {
    loadTitle?: (url: URL, signal: AbortSignal) => Promise<string | undefined>;
    timeoutMs?: number;
    pdfTimeoutMs?: number;
    budgetMs?: number;
};

// One resolver instance is shared by requests, bounding concurrency and
// memory across articles. Failures are cached briefly; successful metadata
// lasts a day. In-flight promises coalesce repeated sources across pages.
export function createReferenceTitleResolver({
    loadTitle = fetchSourceTitle,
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
                // DNS does not accept AbortSignal, so race the whole operation.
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
