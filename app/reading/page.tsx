import type { Metadata } from '@timber-js/app/server';
import { allPages } from 'content-collections';
import { BookSidebar } from '../../components/book-sidebar';
import { SmartLink } from '../../components/link';
import { READING_DESCRIPTION, readingList } from '../../lib/reading';
import { SITE_URL } from '../../lib/structured-data';

export const metadata: Metadata = {
    title: 'Reading list',
    description: READING_DESCRIPTION,
    alternates: { canonical: `${SITE_URL}/reading` },
};

const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' });

export default function ReadingPage() {
    return (
        <>
            <link
                rel="alternate"
                type="application/rss+xml"
                title="Swizec Teller — Reading list"
                href={`${SITE_URL}/reading/rss.xml`}
            />
            <main className="h-feed">
                <h1 className="p-name">Reading list</h1>
                <p>{READING_DESCRIPTION} <a href="/reading/rss.xml">Follow the list via RSS</a>.</p>
                {readingList(allPages).map(entry => (
                    <article className="article-listing h-entry" id={entry.id} key={entry.id}>
                        <h2 className="p-name">{entry.title}</h2>
                        <p>
                            {entry.author} ·{' '}
                            <a className="u-bookmark-of" href={entry.href}>
                                Read {entry.href.endsWith('.pdf') ? 'the PDF' : `on ${new URL(entry.href).hostname.replace(/^www\./, '')}`} ↗
                            </a>
                        </p>
                        <blockquote className="e-content" cite={entry.sourcePath}>
                            <p>{entry.quote}</p>
                        </blockquote>
                        <p>
                            From <SmartLink href={entry.sourcePath}>{entry.sourceTitle}</SmartLink> ·{' '}
                            <a className="u-url" href={entry.permalink} title={`Permalink to ${entry.title}`}>
                                <time className="dt-published" dateTime={entry.published}>
                                    {date.format(new Date(entry.published))}
                                </time>
                            </a>
                        </p>
                    </article>
                ))}
            </main>
            <BookSidebar />
        </>
    );
}
