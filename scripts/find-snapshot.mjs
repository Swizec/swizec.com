// Advisory lookup for a specific public URL. Never requests a new capture.
import { pathToFileURL } from 'node:url';

export async function findSnapshot(href, date, request = fetch) {
    const url = new URL(href);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.port) {
        throw new Error('Provide a public HTTP(S) URL without credentials, port or query parameters.');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(date).toISOString().slice(0, 10) !== date) {
        throw new Error('Use the publication date YYYY-MM-DD.');
    }
    url.hash = '';
    const api = new URL('https://archive.org/wayback/available');
    api.search = new URLSearchParams({ url: url.href, timestamp: date.replaceAll('-', '') });
    const response = await request(api, { signal: AbortSignal.timeout(12000), redirect: 'error' });
    if (!response.ok) throw new Error(`Archive lookup returned ${response.status}`);
    const match = (await response.json()).archived_snapshots?.closest;
    if (!match?.available || match.status !== '200') return;
    const capture = match.url.match(/^https?:\/\/web\.archive\.org\/web\/(\d{14})\/(https?:\/\/.+)$/);
    if (!capture || capture[1] !== match.timestamp) return;
    const original = new URL(capture[2]);
    if (original.host !== url.host || original.username || original.password || original.search ||
        original.pathname.replace(/\/$/, '') !== url.pathname.replace(/\/$/, '')) return;
    return match.url.replace(/^http:/, 'https:');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [, , url, date] = process.argv;
    if (!url || !date) throw new Error('Usage: node scripts/find-snapshot.mjs URL YYYY-MM-DD');
    console.log(await findSnapshot(url, date) ?? 'No matching capture found.');
}
