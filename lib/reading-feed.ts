import { Feed } from 'feed';
import { escapeAttribute, escapeText } from 'entities';
import { READING_DESCRIPTION, type readingList } from './reading.ts';
import { SITE_URL } from './structured-data.ts';

export function readingFeed(entries: ReturnType<typeof readingList>) {
    const link = `${SITE_URL}/reading`;
    const feed = new Feed({
        title: 'Swizec Teller — Reading list',
        description: READING_DESCRIPTION,
        id: link,
        link,
        language: 'en-us',
        copyright: '© Swizec Teller',
        updated: entries.length ? new Date(entries[0].published) : new Date(),
        feedLinks: { rss: `${link}/rss.xml` },
    });

    for (const entry of entries.slice(0, 50)) {
        // A feed reader opens the original. The GUID and permalink point to
        // this bookmark, so fixing the destination won't create a new item.
        const id = `${SITE_URL}${entry.permalink}`;
        const source = `${SITE_URL}${entry.sourcePath}`;
        feed.addItem({
            title: entry.title,
            id,
            link: entry.href,
            date: new Date(entry.published),
            description: entry.quote,
            content: [
                `<p><a href="${escapeAttribute(entry.href)}">${escapeText(entry.title)}</a> by ${escapeText(entry.author)}</p>`,
                `<blockquote><p>${escapeText(entry.quote)}</p></blockquote>`,
                `<p>From <a href="${escapeAttribute(source)}">${escapeText(entry.sourceTitle)}</a> · <a href="${escapeAttribute(id)}">Permalink</a></p>`,
            ].join('\n'),
        });
    }

    return new Response(feed.rss2(), {
        headers: {
            'Content-Type': 'application/rss+xml; charset=utf-8',
            'Cache-Control': 'public, max-age=3600, s-maxage=3600',
        },
    });
}
