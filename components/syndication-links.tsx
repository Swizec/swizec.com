import discovered from '../pages/blog/syndication.json';

const bluesky = new Map<string, string[]>(Object.entries(discovered));
const networks = new Map([
    ['bsky.app', 'Bluesky'],
    ['x.com', 'X'],
    ['twitter.com', 'X'],
    ['linkedin.com', 'LinkedIn'],
]);

export function SyndicationLinks({ path, urls }: { path: string; urls?: readonly string[] }) {
    // Explicit Bluesky links replace the automatic matches. An empty list
    // opts out entirely. Other networks can be added independently.
    const manual = urls?.length === 0 || urls?.some(url => new URL(url).hostname === 'bsky.app');
    const copies = [...new Set([...(urls ?? []), ...(manual ? [] : bluesky.get(path) ?? [])])];
    if (!copies.length) return null;
    const labels = copies.map(url => {
        const host = new URL(url).hostname.replace(/^www\./, '');
        return networks.get(host) ?? host;
    });

    return (
        <p>
            Also posted on{' '}
            {copies.map((url, index) => {
                const name = labels[index];
                const number = labels.slice(0, index + 1).filter(label => label === name).length;
                return (
                    <span key={url}>
                        {index > 0 && ' · '}
                        <a className="u-syndication" rel="syndication" href={url}>
                            {name}{labels.indexOf(name) !== labels.lastIndexOf(name) && ` ${number}`}
                        </a>
                    </span>
                );
            })}
        </p>
    );
}
