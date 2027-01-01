import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const handle = 'Swizec';

function share(post) {
    const id = post.id_str ?? post.id;
    if (typeof id !== 'string' || !/^\d{1,20}$/.test(id) || post.withheld ||
        post.in_reply_to_status_id_str || post.in_reply_to_status_id || post.retweeted_status ||
        /^RT @/i.test(post.full_text ?? post.text ?? '') ||
        post.referenced_tweets?.some(ref => ref.type === 'replied_to' || ref.type === 'retweeted')) return;

    // Display text is shortened. Read destinations from the post's own
    // entities only. Never request a t.co URL or inspect a quoted post.
    const links = [post, post.note_post, post.note_tweet].flatMap(part =>
        (part?.entities?.urls ?? []).flatMap(item => [item.expanded_url, item.unwound_url]).filter(Boolean));
    if (!links.length) return;
    return { time: Date.parse(post.created_at), url: `https://x.com/${handle}/status/${id}`, links };
}

export async function xShares({ token, fetchImpl = fetch, now = Date.now() }) {
    if (!token || /\s/.test(token)) throw new Error('Invalid X API configuration');
    const options = {
        headers: { Authorization: 'Bearer ' + token },
        redirect: 'error',
        signal: AbortSignal.timeout(12_000),
    };
    async function get(url, fallback) {
        let response;
        try {
            response = await fetchImpl('https://api.x.com/2/' + url, options);
            if (response.status === 400 && fallback) {
                // Full-archive search permits one request per second.
                await delay(1000);
                return get(fallback);
            }
            if (response.ok) return await response.json();
        } catch {
            throw new Error('X API request failed');
        }
        throw new Error(`X returned HTTP ${response.status}`);
    }

    // The next essay can be weeks away. Use the full archive with an
    // explicit start time and keep paid reads to one page per refresh.
    const params = new URLSearchParams({
        query: `from:${handle} url:"swizec.com" -is:retweet -is:reply`,
        start_time: new Date(now - 30 * 86_400_000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
        sort_order: 'recency',
        max_results: '10',
        expansions: 'author_id',
        'user.fields': 'username,protected',
    });
    const base = 'tweets/search/all?' + params + '&';
    const result = await get(base + 'post.fields=created_at,entities,note_post,withheld',
        base + 'tweet.fields=created_at,entities,note_tweet,author_id,referenced_tweets,withheld');
    if (result.meta?.result_count === 0) return [];
    if (!Array.isArray(result.data)) throw new Error('Unexpected X search response');
    const user = result.includes?.users?.find(item => item.username?.toLowerCase() === handle.toLowerCase());
    if (user?.protected !== false || !/^\d+$/.test(user.id)) throw new Error('Could not confirm a public @Swizec account');
    return result.data.filter(post => post.author_id === user.id).map(share).filter(Boolean);
}

// X exports JSON wrapped in a JavaScript assignment. Parse the data,
// never execute the files, and leave the rest of the private archive alone.
async function archivePart(directory, file, name) {
    const text = await readFile(path.join(directory, file), 'utf8');
    const prefix = text.match(/^\s*window\.YTD\.(account|tweets?)\.part\d+\s*=\s*/);
    if (prefix?.[1] === name) {
        try {
            const data = JSON.parse(text.slice(prefix[0].length).trim().replace(/;$/, ''));
            if (Array.isArray(data)) return data;
        } catch { /* Do not include private data in parse errors. */ }
    }
    throw new Error(`Invalid X archive file: ${file}`);
}

export async function xArchive(directory) {
    const accounts = await archivePart(directory, 'account.js', 'account');
    if (accounts.length !== 1 || accounts[0]?.account?.username?.toLowerCase() !== handle.toLowerCase()) {
        throw new Error('Expected the @Swizec X archive');
    }
    const files = (await readdir(directory)).filter(file => /^tweets?(?:-part\d+)?\.js$/.test(file));
    if (!files.length) throw new Error('No tweets files in X archive data folder');
    const shares = [];
    for (const file of files) {
        const rows = await archivePart(directory, file, file.startsWith('tweets') ? 'tweets' : 'tweet');
        for (const { tweet } of rows) {
            const item = tweet && share(tweet);
            if (item) shares.push(item);
        }
    }
    return shares;
}
