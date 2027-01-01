import { getSegmentParams } from '@timber-js/app/server';
import { getCategory } from '../../../../lib/categories';
import { siteFeed } from '../../../../lib/rss-route';

export async function GET(): Promise<Response> {
    const { categorySlug } = getSegmentParams();
    const slug = Array.isArray(categorySlug) ? categorySlug[0] : categorySlug;
    const category = slug && await getCategory(slug);
    if (!category || !category.articles) return new Response(null, { status: 404 });

    return siteFeed(category);
}
