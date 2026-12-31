import { allPages } from 'content-collections';
import { isValid, parseISO, subYears } from 'date-fns';
import { indexLaterCitations, laterPosts } from '../lib/later-citations';
import redirects from '../static/_redirects?raw';

type Props = { articleUrl: string; published?: string };

// Build once on the server. No database or per-request scan of the archive.
const index = indexLaterCitations(allPages, redirects);

// Posts older than 10 years get a heads-up that the content may be stale.
// Age is computed at render (build) time from the publish date.
export function OldPostNote({ articleUrl, published }: Props) {
    if (!published) return null;

    const publishedDate = parseISO(published);
    if (!isValid(publishedDate) || publishedDate > subYears(new Date(), 10)) {
        return null;
    }

    const posts = laterPosts(index, articleUrl);
    const latest = posts[0];
    return (
        <p className="old-post-note">
            Hi 👋 you&apos;re reading a pretty old post! I started writing on
            here back in high school and this page may not reflect my current
            views.{' '}
            {latest ? (
                <>
                    I linked back here in <a href={latest.path}>{latest.title}</a>{' '}
                    ({latest.published.slice(0, 4)}).
                    {posts.length > 1 && (
                        <> <a href="#later-citations">See all {posts.length} later posts</a>.</>
                    )}
                </>
            ) : (
                <>Check out the related articles and categories below for more recent writing.</>
            )}
        </p>
    );
}

const PREVIEW_SIZE = 3;
const date = new Intl.DateTimeFormat('en-US', {
    year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC',
});

export function LaterCitations({ articleUrl, published }: Props) {
    if (!published) return null;
    const posts = laterPosts(index, articleUrl);
    if (!posts.length) return null;

    const rows = posts.map(post => (
        <li key={post.path}>
            <time dateTime={post.published}>{date.format(new Date(post.published))}</time>{' '}
            <a href={post.path}>{post.title}</a>
        </li>
    ));
    const more = rows.length - PREVIEW_SIZE;

    return (
        <section className="later-citations" id="later-citations" aria-labelledby="later-citations-title">
            <h2 id="later-citations-title">Later posts that link here</h2>
            <ul>{rows.slice(0, PREVIEW_SIZE)}</ul>
            {more > 0 && (
                <details>
                    <summary>{more} more {more === 1 ? 'post' : 'posts'}</summary>
                    <ul>{rows.slice(PREVIEW_SIZE)}</ul>
                </details>
            )}
        </section>
    );
}
