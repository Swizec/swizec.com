const networks = new Map([
    ['bsky.app', 'Bluesky'],
    ['x.com', 'X'],
    ['twitter.com', 'X'],
    ['linkedin.com', 'LinkedIn'],
]);

export function SyndicationLinks({ urls }: { urls?: readonly string[] }) {
    if (!urls?.length) return null;

    return (
        <p>
            Also posted on{' '}
            {[...new Set(urls)].map((url, index) => {
                const host = new URL(url).hostname.replace(/^www\./, '');
                return (
                    <span key={url}>
                        {index > 0 && ' · '}
                        <a className="u-syndication" rel="syndication" href={url}>
                            {networks.get(host) ?? host}
                        </a>
                    </span>
                );
            })}
        </p>
    );
}
