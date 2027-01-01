// Local preview only. Never open a browser, authenticate, or publish a post.
import { pathToFileURL } from 'node:url';
import { selectNewsletterArticle } from './newsletter/prepare.mjs';

const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });
const graphemes = text => Array.from(segmenter.segment(text), part => part.segment);

// Keep the full canonical URL. Bluesky limits the complete post to 300
// graphemes and 3,000 UTF-8 bytes, including whitespace and emoji sequences.
function fitDraft(text, url) {
    const suffix = `\n\n${url}`;
    const available = 300 - graphemes(suffix).length;
    const bytes = 3000 - Buffer.byteLength(suffix);
    if (available < 2 || bytes < 4) throw new Error('Article URL is too long for a Bluesky draft');

    const parts = graphemes(text);
    if (parts.length <= available && Buffer.byteLength(text) <= bytes) return text + suffix;

    const kept = parts.slice(0, available - 1);
    while (Buffer.byteLength(kept.join('') + '…') > bytes) kept.pop();
    // Prefer a complete word when a nearby space is available.
    let prefix = kept.join('');
    if (!/\s/.test(parts[kept.length])) prefix = prefix.replace(/ [^\s]{1,20}$/u, '');
    return prefix.trimEnd() + '…' + suffix;
}

export async function shareDraft(options = {}) {
    const { data, articleUrl } = await selectNewsletterArticle(options);
    // Newsletter links have a trailing slash. The canonical URL in the
    // article's metadata and the RSS item ID both omit it.
    const url = new URL(articleUrl.replace(/\/$/, '')).href;
    const title = data.title.trim().replace(/\s+/g, ' ');
    const description = String(data.description || data.subtitle || '').trim().replace(/\s+/g, ' ');
    const text = fitDraft(description && description !== title ? `${title}\n\n${description}` : title, url);

    // https://bsky.network/docs/intent-links/
    const compose = new URL('https://bsky.app/intent/compose');
    compose.searchParams.set('text', text);
    return { text, compose: compose.href };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        const args = process.argv.slice(2);
        // selectNewsletterArticle suggests --article when publication dates tie.
        if (args[0] === '--article' && args.length === 2) args.shift();
        if (args.length > 1 || args[0]?.startsWith('-')) {
            throw new Error('Usage: node scripts/share-article.mjs [pages/blog/<slug>/index.mdx]');
        }
        const { text, compose } = await shareDraft({ article: args[0] });
        console.log(`${text}\n\nReview on Bluesky after the article is live\n${compose}`);
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
