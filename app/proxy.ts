import { allPages } from 'content-collections';
import { retiredPaths } from '../lib/archived-links';
import { slugify } from '../lib/categories';
import { redirectDestination, redirectKey, siteRedirects } from '../lib/site-redirects';
import redirectsFile from '../static/_redirects?raw';

const redirectMap = siteRedirects(redirectsFile, allPages);

export default async function proxy(req: Request, next: () => Promise<Response>) {
    const url = new URL(req.url);
    const dest = redirectDestination(url, redirectMap);
    if (dest) return Response.redirect(dest.href, 301);

    // Never pass query parameters or POST bodies to the archive.
    const snapshot = retiredPaths.get(redirectKey(url.pathname));
    if (snapshot && (req.method === 'GET' || req.method === 'HEAD')) {
        return Response.redirect(snapshot, 302);
    }

    // Legacy category URLs used the lowercased name with literal spaces
    // (/categories/front%20end/); canonical form is the dash slug. Redirect
    // any single-segment /categories/ path that isn't already in slug form —
    // deeper paths (opengraph-image.png) belong to the route, not a name.
    const categoryMatch = redirectKey(url.pathname).match(/^\/categories\/([^/]+)$/);
    if (categoryMatch) {
        const slug = slugify(categoryMatch[1]);
        if (slug && slug !== categoryMatch[1]) {
            const dest = new URL(`/categories/${slug}${url.search}`, url.origin).href;
            return Response.redirect(dest, 301);
        }
    }

    return next();
}
