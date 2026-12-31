// Run from the repo root. No site build, MDX execution, or network access required.
// --external adds a bounded, rotating sample. --json emits a machine-readable report.
import { globSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { guardedFetch } from 'guarded-fetch';
import matter from 'gray-matter';
import { mdxToHast } from 'satteri';
import { retiredPaths } from '../lib/archived-links.ts';
import { redirectDestination, redirectKey, siteRedirects } from '../lib/site-redirects.ts';

const site = 'https://swizec.com';
const local = (url) => ['swizec.com', 'www.swizec.com'].includes(url.hostname) && !url.port;
// Keep in sync with lib/categories.ts, which imports the virtual content collection.
const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const privateParameter = /^(api_?key|auth|token|access_token|secret|signature|session|password|email|vote)$/i;

// Use the site's MDX parser. Unlike the Sources sidebar we also want linked
// images, embeds, reference definitions in use and standalone pages.
export function linksIn(source) {
    const links = [];
    function visit(node) {
        const name = node.tagName ?? node.name;
        const key = name === 'a' || name === 'SmartLink' ? 'href' : name === 'img' ? 'src' : undefined;
        if (key) {
            const href = node.properties?.[key] ?? node.attributes?.find(a => a.name === key)?.value;
            if (typeof href === 'string' && !href.startsWith('#')) {
                links.push({ href, line: node.position.start.line });
            }
        }
        node.children?.forEach(visit);
    }
    visit(mdxToHast(source, { features: { gfm: true, frontmatter: true } }));
    return links;
}

export function resolveLink(url, redirects) {
    const seen = new Set();
    while (local(url)) {
        const key = redirectKey(url.pathname);
        if (seen.has(key)) return { problem: 'redirect loop' };
        seen.add(key);
        const dest = redirectDestination(url, redirects);
        if (dest) {
            url = dest;
            continue;
        }
        const category = key.match(/^\/categories\/([^/]+)$/)?.[1];
        if (category && slug(category) && slug(category) !== category) {
            url = new URL('/categories/' + slug(category), site);
            continue;
        }
        return { key };
    }
    url.hash = '';
    if (url.username || url.password || url.port) return { problem: 'unsupported URL' };
    // Don't replay signed links or print credentials in a scheduled report.
    if ([...url.searchParams.keys()].some(key => privateParameter.test(key))) return { skip: true };
    return { external: url.href };
}

function fileExists(filename) {
    return statSync(filename, { throwIfNoEntry: false })?.isFile() ?? false;
}

function assetExists(file, href, key) {
    if (/^\/(wp-content|pdfs)\//.test(key) && !key.includes('..') && fileExists('static' + key)) return true;
    if (/^(?:\/|[a-z][a-z\d+.-]*:)/i.test(href)) return false;
    // Vite resolves article-relative assets against the MDX file. Imported
    // names can contain actual percent signs as well as encoded spaces.
    const raw = href.split(/[?#]/)[0];
    for (const candidate of [raw, redirectKey(raw)]) {
        const asset = path.join(path.dirname(file), candidate);
        if (asset.startsWith('pages/') && fileExists(asset)) return true;
    }
    return false;
}

export function audit(known = {}) {
    const pages = [];
    const routes = new Set([...retiredPaths.keys(), '/', '/blog', '/categories', '/favicon.ico']);
    const topicFeeds = fileExists('app/categories/[categorySlug]/rss.xml/route.ts');
    const refs = [];
    for (const file of globSync('app/**/{route.ts,page.tsx}')) {
        if (!file.includes('[')) routes.add(path.dirname(file).slice(3) || '/');
    }
    for (const file of globSync('pages/**/*.{md,mdx}').sort()) {
        const source = readFileSync(file, 'utf8');
        const { data } = matter(source);
        const id = file.slice('pages/'.length).replace(/\.mdx?$/, '');
        const base = '/' + id.replace(/(^|\/)index$/, '');
        routes.add(base);
        pages.push({ redirect_from: data.redirect_from, _meta: { path: id } });
        if (data.published && data.categories) {
            for (const category of data.categories.split(',')) {
                const route = '/categories/' + slug(category);
                routes.add(route);
                if (topicFeeds) routes.add(route + '/rss.xml');
            }
        }
        for (const ref of linksIn(source)) refs.push({ ...ref, base, file });
    }

    const rules = readFileSync('static/_redirects', 'utf8');
    const redirects = siteRedirects(rules, pages);
    // Vercel handles these before the proxy. Audit the rules themselves too,
    // even if a stale redirect isn't linked from any current page.
    for (const { source, destination } of JSON.parse(readFileSync('vercel.json', 'utf8')).redirects) {
        redirects.set(redirectKey(source), destination);
        refs.push({ href: source, file: 'vercel.json', base: '/' });
    }
    rules.split('\n').forEach((line, i) => {
        const [href, target] = line.trim().split(/\s+/);
        if (target) refs.push({ href, file: 'static/_redirects', line: i + 1, base: '/' });
    });

    const external = new Map();
    const problems = [];
    for (const { href, base, file, line } of refs) {
        const source = line ? file + ':' + line : file;
        if (!URL.canParse(href, site + base + '/')) {
            problems.push({ source, href, problem: 'invalid URL' });
            continue;
        }
        const url = new URL(href, site + base + '/');
        if (!['http:', 'https:'].includes(url.protocol)) continue;
        const result = resolveLink(url, redirects);
        if (result.skip) continue;
        if (result.external) {
            const sources = external.get(result.external) ?? new Set();
            sources.add(source);
            external.set(result.external, sources);
        } else if (result.problem) {
            problems.push({ source, href: url.pathname, problem: result.problem });
        } else if (!routes.has(result.key) && !assetExists(file, href, result.key)) {
            const archived = known[result.key]?.includes(file) ?? false;
            problems.push({ source, href, target: result.key, problem: 'missing', known: archived });
        }
    }
    return { pages: pages.length, references: refs.length, problems, external };
}

// Stable daily batches visit every distinct URL, including the last partial batch.
export function dailyBatch(links, limit, now = Date.now()) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error('--limit must be an integer from 1 to 500');
    // Files were sorted before extraction. Keep that order to spread common
    // hosts across batches instead of checking 50 links from one site at once.
    const urls = [...links.keys()];
    const start = (Math.floor(now / 86_400_000) % (Math.ceil(urls.length / limit) || 1)) * limit;
    return urls.slice(start, start + limit);
}

export async function probe(links, { limit = 50, fetch, wait = sleep } = {}) {
    const batch = dailyBatch(links, limit);
    const findings = [];
    const throttled = new Set();
    let checked = 0;
    for (const href of batch) {
        const url = new URL(href);
        if (throttled.has(url.hostname)) continue;
        if (checked) await wait(1000);
        checked++;
        let status;
        try {
            // Some sites reject HEAD. Stop the GET as soon as the status is
            // available. guardedFetch rechecks DNS/IP policy on every redirect.
            const response = await guardedFetch(url, {
                fetch,
                timeoutMs: 5000,
                maxRedirects: 3,
                headers: { 'User-Agent': 'SwizecLinkChecker/1.0 (+https://swizec.com)', 'Accept-Encoding': 'identity' },
            });
            await response.body?.cancel();
            if (response.ok) continue;
            status = response.status;
            if (status === 429) throttled.add(url.hostname);
        } catch (error) {
            status = error.code ?? 'network_error';
        }
        const problem = [404, 410].includes(status) ? 'missing' : 'inconclusive';
        findings.push({ href, status, problem, sources: [...links.get(href)] });
    }
    return { checked, skipped: batch.length - checked, findings };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const { values } = parseArgs({ options: {
        json: { type: 'boolean' },
        external: { type: 'boolean' },
        limit: { type: 'string', default: '50' },
    } });
    const baseline = JSON.parse(readFileSync(new URL('./known-missing-links.json', import.meta.url), 'utf8'));
    const { external, ...report } = audit(baseline);
    report.externalUrls = external.size;
    report.newProblems = report.problems.filter(p => !p.known).length;
    if (values.external) report.external = await probe(external, { limit: Number(values.limit) });
    if (values.json) {
        console.log(JSON.stringify(report, null, 2));
    } else {
        console.log(`${report.pages} pages, ${report.references} references, ${external.size} distinct external URLs.`);
        for (const p of report.problems) {
            if (!p.known) console.log(`${p.source} ${p.problem} ${p.href}`);
        }
        console.log(`${report.newProblems} new problems, ${report.problems.length - report.newProblems} known legacy references (--json for details).`);
        if (report.external) {
            console.log(`${report.external.checked} external URLs checked, ${report.external.skipped} skipped.`);
            for (const p of report.external.findings) console.log(`${p.sources[0]} ${p.status} ${p.problem} ${p.href}`);
        }
    }
    if (report.newProblems) process.exitCode = 1;
}
