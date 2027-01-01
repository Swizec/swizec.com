import { parse } from 'csv-parse/sync';

function postUrl(urn) {
    if (typeof urn === 'string' && /^urn:li:(?:share|ugcPost|activity):\d+$/.test(urn)) {
        return 'https://www.linkedin.com/feed/update/' + urn;
    }
}

function permalink(link) {
    if (link?.startsWith('urn:')) return postUrl(link);
    const url = URL.parse(link);
    if (!url || url.protocol !== 'https:' || url.username || url.password ||
        !['linkedin.com', 'www.linkedin.com'].includes(url.host)) return;
    const path = url.pathname.replace(/\/$/, '');
    const id = path.match(/^\/feed\/update\/([^/]+)$/)?.[1];
    if (id) return postUrl(id.replace(/%3a/gi, ':'));
    if (/^\/posts\/[\w-]+-(?:activity|share|ugcPost)-\d+(?:-[\w-]+)?$/.test(path)) {
        return 'https://www.linkedin.com' + path;
    }
}

// Keep every destination so the caller can reject roundups. Never follow
// short links or include media thumbnails as article destinations.
function candidate(time, url, source, commentary) {
    if (!url || !Number.isSafeInteger(time) || time <= 0) return;
    const text = typeof commentary === 'string' ? commentary : '';
    const links = new Set();
    const add = href => {
        const link = typeof href === 'string' && URL.parse(href);
        if (link && ['https:', 'http:'].includes(link.protocol) && !link.username && !link.password) {
            links.add(link.href);
        }
    };
    add(source);
    for (const [href] of text.matchAll(/https?:\/\/[^\s<>"“”]+/gi)) {
        add(href.replace(/[.,!?:;')\]}…’\\]+$/, ''));
    }
    if (links.size) return { time, url, links: [...links] };
}

function timestamp(date) {
    // Shares.csv usually omits the UTC suffix. Keep imports independent
    // of the computer's local time zone.
    const parts = date?.trim().match(/^(\d{4}-\d\d-\d\d)(?:[ T](\d\d:\d\d:\d\d(?:\.\d+)?))?(Z| UTC|[+-]\d\d:?\d\d)?$/);
    if (!parts) return;
    const [, day, clock = '00:00:00', zone] = parts;
    const calendarDay = new Date(day).toJSON();
    if (!calendarDay?.startsWith(day)) return;
    return Date.parse(day + 'T' + clock + (!zone || zone === ' UTC' ? 'Z' : zone));
}

export function linkedinExport(csvText) {
    let rows;
    try {
        rows = parse(csvText, {
            bom: true, skip_empty_lines: true, trim: true,
            columns: header => header.map(name => name.toLowerCase().replace(/[\s_-]/g, '')),
            group_columns_by_name: true,
        });
    } catch {
        // CSV parser errors can contain private posts.
        throw new Error('Could not parse LinkedIn Shares.csv');
    }
    return rows.map(row => {
        // MEMBER_NETWORK doesn't distinguish public and connections-only shares.
        if (Object.values(row).some(Array.isArray) || !/^(?:PUBLIC|ANYONE)$/i.test(row.visibility?.trim())) return;
        return candidate(timestamp(row.date), permalink(row.sharelink), row.sharedurl, row.sharecommentary);
    }).filter(Boolean);
}

export async function linkedinShares({ accessToken, personUrn, version, fetchImpl = fetch }) {
    if (!accessToken || /\s/.test(accessToken) || !/^urn:li:person:[\w-]+$/.test(personUrn) ||
        !/^\d{4}(?:0[1-9]|1[0-2])$/.test(version)) throw new Error('Invalid LinkedIn API configuration');

    const endpoint = new URL('https://api.linkedin.com/rest/posts');
    endpoint.search = new URLSearchParams({ q: 'author', author: personUrn, count: '100', sortBy: 'CREATED' });
    let response, body;
    try {
        response = await fetchImpl(endpoint.href, {
            redirect: 'error',
            signal: AbortSignal.timeout(10_000),
            headers: {
                Authorization: 'Bearer ' + accessToken,
                'Linkedin-Version': version,
                'X-RestLi-Protocol-Version': '2.0.0',
                'X-RestLi-Method': 'FINDER',
            },
        });
        if (response.ok) body = await response.json();
    } catch {
        throw new Error('LinkedIn posts request failed');
    }
    if (!response.ok) throw new Error('LinkedIn returned HTTP ' + response.status);
    if (!Array.isArray(body?.elements)) throw new Error('Unexpected LinkedIn posts response');
    return body.elements.map(post => {
        if (post?.author !== personUrn || post.visibility !== 'PUBLIC' ||
            post.lifecycleState !== 'PUBLISHED' || post.reshareContext) return;
        return candidate(post.publishedAt ?? post.createdAt, postUrl(post.id),
            post.content?.article?.source, post.commentary);
    }).filter(Boolean);
}
