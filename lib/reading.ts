// Pick a source cited in an essay and a short quote from that essay. Keep the
// id stable when correcting a title or a URL. It's the reading list permalink.
export const readingSelections = [
    {
        id: 'aroma',
        title: 'Aroma: Code Recommendation via Structural Code Search',
        author: 'Sifei Luan and coauthors',
        href: 'https://arxiv.org/abs/1812.01158',
        sourceSlug: 'if-you-liked-it-you-shoulda-put-a-linter-on-it',
        quote: "I even added a linter to catch code repetition using the Aroma paper from Facebook. But now our agents know to avoid this and we haven't caught any copypasta in PR.",
    },
    {
        id: 'integration',
        title: "You Can't Buy Integration",
        author: 'Brandon Byars',
        href: 'https://martinfowler.com/articles/cant-buy-integration.html',
        sourceSlug: 'software-has-no-value',
        quote: 'My thinking these days is to buy first, iterate quickly to a working solution, then build our own as customization needs grow.',
    },
    {
        id: 'refactoring',
        title: 'The Economic Benefit of Refactoring',
        author: 'Giles Edwards-Alexander',
        href: 'https://martinfowler.com/articles/exploring-gen-ai/refactoring-economic-benefit.html',
        sourceSlug: 'when-code-is-cheap-judgement-becomes-the-job',
        quote: 'The less code your agents have to read and touch to make a change, the fewer tokens they burn. The more navigable your code structure, the quicker agents get to where they need.',
    },
    {
        id: 'architecture-astronauts',
        title: 'Don’t Let Architecture Astronauts Scare You',
        author: 'Joel Spolsky',
        href: 'https://www.joelonsoftware.com/2001/04/21/dont-let-architecture-astronauts-scare-you/',
        sourceSlug: 'how-to-be-useful-as-a-software-architect',
        quote: 'The worst architects write lots of docs nobody reads, make proclamations of The One True Way, and fall out of touch.',
    },
    {
        id: 'software-garden',
        title: 'Tending Your Software Garden',
        author: 'Jeff Atwood',
        href: 'https://blog.codinghorror.com/tending-your-software-garden/',
        sourceSlug: 'theory-of-constraints-ai-and-code-review',
        quote: 'Do codebase gardening by nudging folks into better patterns and look for common problems or challenges that we can fix at a platform or system level.',
    },
    {
        id: 'communication',
        title: 'A Mathematical Theory of Communication',
        author: 'Claude Shannon',
        href: 'https://people.math.harvard.edu/~ctm/home/text/others/shannon/entropy/entropy.pdf',
        sourceSlug: 'just-read-the-paper',
        quote: "That paper made me realize my professor's entire class was based on 1 formula. Everything else derives from that in different situations. That's it. Memorize one formula and you can pass the class.",
    },
    {
        id: 'great-work',
        title: 'How to Do Great Work',
        author: 'Paul Graham',
        href: 'https://paulgraham.com/greatwork.html',
        sourceSlug: 'software-engineer-interviews-for-the-age-of-ai',
        quote: 'You need great engineers because knowledge expands fractally. Demos are easy, production is hard.',
    },
    {
        id: 'todont',
        title: 'Todon’t',
        author: 'Jeff Atwood',
        href: 'https://blog.codinghorror.com/todont/',
        sourceSlug: 'the-best-engineers-just-get-shit-done-sometimes-with-ai',
        quote: "You don't need an elaborate system. Stop wasting time on TODO apps. What are your top 3 priorities today? Do those.",
    },
];

type Article = {
    _meta: { path: string };
    title: string;
    published?: string;
    articleReferences: readonly { href: string }[];
};

// Reuse the citation index so a draft, removed citation, or future post
// never leaks into the page or its feed. No external lookups at request time.
export function readingList(pages: readonly Article[], now = new Date()) {
    const byPath = new Map(pages.map(page => [page._meta.path.replace(/\/index$/, ''), page]));
    return readingSelections.flatMap(selection => {
        const path = `blog/${selection.sourceSlug}`;
        const article = byPath.get(path);
        if (!article?.published || article.published > now.toISOString()) return [];
        if (!article.articleReferences.some(({ href }) => href === selection.href)) return [];

        return [{
            ...selection,
            permalink: `/reading#${selection.id}`,
            sourcePath: `/${path}`,
            sourceTitle: article.title,
            published: article.published,
        }];
    }).sort((a, b) => b.published.localeCompare(a.published));
}

export const READING_DESCRIPTION = 'Papers and essays I’ve linked to, with a quote from the post where I wrote about each one.';
