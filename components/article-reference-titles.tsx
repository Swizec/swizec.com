import { allPages } from 'content-collections';
import { resolveReferenceTitles } from '../lib/reference-titles';
import { ArticleReferenceTitles, type ArticleReference } from './article-references';

// This component lives under Suspense: source websites cannot delay the
// article shell. Only compiler-selected links are fetched, never user input.
export async function ResolvedArticleReferenceTitles({
    references,
    articleUrl,
}: {
    references: ArticleReference[];
    articleUrl: string;
}) {
    const resolved = await resolveReferenceTitles(references, articleUrl, { pages: allPages });
    return <ArticleReferenceTitles references={resolved} />;
}
