import { pathToFileURL } from 'node:url';
import { mdxToJs } from 'satteri';
import { satteriArticleReferences } from '../mdx-plugins/satteri-article-references.mjs';
import { satteriEmbeds } from '../mdx-plugins/satteri-embeds.mjs';
import { satteriNewsletterCleanup } from '../mdx-plugins/satteri-newsletter-cleanup.mjs';

// Use the article renderer's citation rules, including removal of newsletter
// boilerplate and social embeds. Don't execute MDX or load any media.
export async function extractArticleReferences(source, filePath) {
    let references = [];
    await mdxToJs(source, {
        features: { gfm: true, frontmatter: true },
        fileURL: pathToFileURL(filePath),
        mdastPlugins: [satteriNewsletterCleanup, satteriEmbeds()],
        hastPlugins: [satteriArticleReferences((sources) => { references = sources; })],
    });
    return references;
}
