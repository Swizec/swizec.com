import type { ArticleReference } from './reference-titles';

export function extractArticleReferences(source: string, filePath: string): Promise<ArticleReference[]>;
