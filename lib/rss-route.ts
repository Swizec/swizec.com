import { allPages } from 'content-collections';
import type { Category } from './categories';
import { rssResponse } from './rss';

// Load the same modules as the article route, only for items with local
// assets. The RSS renderer never mounts the React tree or fetches embeds.
const modules = import.meta.glob<{ rssAssets?: Record<string, string> }>('/pages/**/*.{mdx,md}');

export function siteFeed(category?: Category): Promise<Response> {
    return rssResponse(allPages, {
        category,
        async loadAssets(page) {
            const load = modules[`/pages/${page._meta.filePath}`];
            return (await load?.())?.rssAssets ?? {};
        },
    });
}
