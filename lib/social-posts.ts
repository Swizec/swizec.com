// Imported by server components only. Unlike a runtime cache, the text and
// original URL stay in Git with the article even if the provider disappears.
type SavedPost = { text: string; uri?: string; cid?: string };
const files = import.meta.glob<Record<string, SavedPost>>('/pages/blog/**/social-posts.json', {
  eager: true,
  import: 'default',
});

export const socialPosts = new Map(Object.values(files).flatMap(posts => Object.entries(posts)));
