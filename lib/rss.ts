import { Feed } from 'feed';
import type { Page } from 'content-collections';
import type { Category } from './categories';
import { rssMarkdown } from './rss-markdown.mjs';

const SITE_URL = 'https://swizec.com';
const AUTHOR = { name: 'Swizec Teller', email: 'hi@swizec.com', link: SITE_URL };

interface FeedOptions {
    category?: Category;
    now?: Date;
    loadAssets?: (page: Page) => Promise<Record<string, string>>;
}

function pagePath(page: Page): string {
    return `/${page._meta.path.replace(/\/index$/, '')}`;
}

// feed's XML serializer splits only the first CDATA terminator. Encode
// these in the item text before serialization, including in code examples.
function cdata(value: string): string {
    return value.replaceAll(']]>', ']]&gt;');
}

export async function rssResponse(
    pages: readonly Page[],
    { category, loadAssets, now = new Date() }: FeedOptions = {},
): Promise<Response> {
    // Match the exact set on the category page, independent of archive
    // pagination. Keep interviews and other dated pages in the main feed.
    const paths = category && new Set(category.articles.map(article => article.path));
    const published = pages
        .filter(page => page.published && new Date(page.published) <= now && (!paths || paths.has(pagePath(page))))
        .sort((a, b) => b.published!.localeCompare(a.published!))
        .slice(0, 50);

    const link = category ? `${SITE_URL}/categories/${category.slug}` : SITE_URL;
    const feed = new Feed({
        title: category ? `${AUTHOR.name} — ${category.name}` : AUTHOR.name,
        description: category ? `Articles about ${category.name} by ${AUTHOR.name}` : 'A geek with a hat',
        id: link,
        link,
        language: 'en-us',
        copyright: `© ${now.getFullYear()} Swizec Teller`,
        updated: published.length ? new Date(published[0].published!) : now,
        feedLinks: { rss: `${link}/rss.xml` },
        author: AUTHOR,
    });

    const items = await Promise.all(published.map(async page => {
        // Preserve the original slashless item IDs across all feeds, even
        // when an article changes or moves between categories.
        const url = `${SITE_URL}${pagePath(page)}`;
        const html = await rssMarkdown.process({
            value: page.content,
            data: { articleUrl: url, loadAssets: () => loadAssets?.(page) },
        });
        return {
            title: cdata(page.title),
            id: url,
            link: url,
            date: new Date(page.published!),
            description: page.description ? cdata(page.description) : undefined,
            content: cdata(String(html)),
            author: [AUTHOR],
        };
    }));
    for (const item of items) feed.addItem(item);

    // Historical IRC logs include U+0001. XML 1.0 disallows control
    // characters even in CDATA, so a single quote could break a whole feed.
    const xml = feed.rss2().replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/gu, '');
    return new Response(xml, {
        headers: {
            'Content-Type': 'application/rss+xml; charset=utf-8',
            'Cache-Control': 'public, max-age=3600, s-maxage=3600',
        },
    });
}
