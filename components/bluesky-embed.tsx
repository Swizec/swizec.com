import { socialPosts } from '../lib/social-posts';

type BskyOEmbed = {
  html?: unknown;
};

const bskyHtmlCache = new Map<string, Promise<string | null>>();

async function fetchBskyHtml(url: string): Promise<string | null> {
  const oembedUrl = new URL('https://embed.bsky.app/oembed');
  oembedUrl.searchParams.set('url', url);

  try {
    const response = await fetch(oembedUrl, { signal: AbortSignal.timeout(4_000) });
    if (!response.ok) return null;

    const data = (await response.json()) as BskyOEmbed;
    if (typeof data.html !== 'string') return null;
    // Strip inline script tags — we load embed.js separately via BlueskyEmbedScript
    return data.html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').trim();
  } catch {
    return null;
  }
}

function bskyHtml(url: string) {
  const cached = bskyHtmlCache.get(url);
  if (cached) return cached;

  const promise = fetchBskyHtml(url);
  bskyHtmlCache.set(url, promise);
  return promise;
}

export async function BlueskyEmbed({ url }: { url: string }) {
  const saved = socialPosts.get(url);
  const html = saved ? null : await bskyHtml(url);

  return (
    <div className="swizec-embed swizec-embed-bsky">
      {html ? (
        <div dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <blockquote
          className={saved ? 'bluesky-embed' : undefined}
          data-bluesky-uri={saved?.uri}
          data-bluesky-cid={saved?.cid}
        >
          {saved && <p style={{ whiteSpace: 'pre-wrap' }}>{saved.text}</p>}
          <a href={url}>{saved ? 'Swizec Teller on Bluesky' : url}</a>
        </blockquote>
      )}
    </div>
  );
}
