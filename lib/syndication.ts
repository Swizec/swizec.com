const networks = new Map([
    ['bsky.app', 'Bluesky'],
    ['x.com', 'X'],
    ['twitter.com', 'X'],
    ['linkedin.com', 'LinkedIn'],
]);

export function networkName(url: string) {
    const host = new URL(url).hostname.replace(/^www\./, '');
    return networks.get(host) ?? host;
}

// Explicit links replace discovered matches for that network only.
export function syndicationLinks(discovered: readonly string[], manual?: readonly string[]) {
    if (manual?.length === 0) return [];
    const overrides = new Set(manual?.map(networkName));
    return [...new Set([...(manual ?? []), ...discovered.filter(url => !overrides.has(networkName(url)))])];
}
