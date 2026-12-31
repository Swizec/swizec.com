type RedirectPage = {
    _meta: { path: string };
    redirect_from?: readonly string[];
};

// A browser encodes emoji and arrows. Some imported WordPress aliases are
// already escaped, with lowercase hex digits. Decode each side exactly once.
export function redirectKey(path: string): string {
    try {
        path = decodeURIComponent(path);
    } catch {
        // Keep malformed escapes literal instead of throwing on a request.
    }
    return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
}

export function siteRedirects(file: string, pages: Iterable<RedirectPage>): Map<string, string> {
    const redirects = new Map<string, string>();
    for (const line of file.split('\n')) {
        const [from, to] = line.trim().split(/\s+/);
        if (from && to) redirects.set(redirectKey(from), to);
    }
    for (const page of pages) {
        if (!page.redirect_from?.length) continue;
        const canonical = `/${page._meta.path.replace(/\/index$/, '')}`;
        for (const from of page.redirect_from) {
            const key = redirectKey(from.startsWith('/') ? from : `/${from}`);
            // Explicit overrides take priority over imported aliases.
            if (!redirects.has(key)) redirects.set(key, canonical);
        }
    }
    return redirects;
}

export function redirectDestination(url: URL, redirects: ReadonlyMap<string, string>): URL | undefined {
    const path = redirectKey(url.pathname);
    // Imported WordPress query permalinks must never claim the blog archive.
    const post = path === '/blog' ? url.searchParams.get('p') : null;
    const alias = post && /^\d+$/.test(post) ? redirects.get(`/blog/?p=${post}`) : undefined;
    const target = alias ?? redirects.get(path);
    if (!target) return;
    const dest = new URL(target, url.origin);
    // Keep repeated incoming parameters. Explicit destination values win.
    const targetKeys = new Set(dest.searchParams.keys());
    for (const [key, value] of url.searchParams) {
        if (alias && key === 'p') continue;
        if (!targetKeys.has(key)) dest.searchParams.append(key, value);
    }
    return dest;
}
