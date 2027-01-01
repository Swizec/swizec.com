import { redirectKey } from './site-redirects.ts';

// Only paths whose originals have disappeared. Keep the public path alive
// with a temporary redirect until a local copy is recovered. Wayback's im_
// variant returns the image itself without the replay toolbar.
export const retiredPaths = new Map([
    ['/blog/projects-portfolio', 'https://web.archive.org/web/20091120213652/http://swizec.com:80/blog/projects-portfolio'],
    ['/code/firefox-scaling-quirk.html', 'https://web.archive.org/web/20111022204430/http://swizec.com:80/code/firefox-scaling-quirk.html'],
    ['/code/styledButton', 'https://web.archive.org/web/20090221001452/http://swizec.com:80/code/styledButton/'],
    ['/code/styledButton/example.png', 'https://web.archive.org/web/20101223092850im_/http://swizec.com/code/styledButton/example.png'],
    ['/code/styledButton/normal_example.png', 'https://web.archive.org/web/20101223093031im_/http://swizec.com/code/styledButton/normal_example.png'],
    ['/code/styledButton/FF2_example.png', 'https://web.archive.org/web/20101223093111im_/http://swizec.com/code/styledButton/FF2_example.png'],
    ['/code/styledButton/ie6_example.png', 'https://web.archive.org/web/20101130071407im_/http://swizec.com/code/styledButton/ie6_example.png'],
    ['/includes/editor_upload/Image/sneeks/01_thumb.jpg', 'https://web.archive.org/web/20070720122337im_/http://swizec.com/includes/editor_upload/Image/sneeks/01_thumb.jpg'],
    ['/includes/editor_upload/Image/sneeks/05_prev.jpg', 'https://web.archive.org/web/20070625020844im_/http://swizec.com/includes/editor_upload/Image/sneeks/05_prev.jpg'],
    ['/includes/editor_upload/Image/tablet_1_t.png', 'https://web.archive.org/web/20070625020944im_/http://swizec.com/includes/editor_upload/Image/tablet_1_t.png'],
]);

// Key external copies by citing post too. An essay published years later
// may refer to a different version of exactly the same URL.
const snapshots = new Map([
    ['/blog/why-programmers-work-at-night-2', new Map([
        ['http://www.paulgraham.com/makersschedule.html', 'https://web.archive.org/web/20111219093911/http://www.paulgraham.com/makersschedule.html'],
    ])],
]);

export type ArchivedVersion = {
    original: string;
    snapshot: string;
    linked: string;
    captured: string;
};

export function archivedVersion(href: string, article: string, published?: string): ArchivedVersion | undefined {
    if (!published) return;
    const url = new URL(href, new URL(article, 'https://swizec.com'));
    const snapshot = url.origin === 'https://swizec.com'
        ? retiredPaths.get(redirectKey(url.pathname))
        : snapshots.get(redirectKey(article))?.get(url.href);
    const date = snapshot?.match(/^https:\/\/web\.archive\.org\/web\/(\d{4})(\d{2})(\d{2})/);
    if (!snapshot || !date) return;
    return {
        original: url.href,
        snapshot,
        linked: published.slice(0, 10),
        captured: `${date[1]}-${date[2]}-${date[3]}`,
    };
}
