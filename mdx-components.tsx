import type { MDXComponents } from 'mdx/types';
import type { ComponentProps } from 'react';
import { SmartLink } from './components/link';
import { ReferenceLink } from './components/article-references';

function ContentLink(props: ComponentProps<'a'> & { 'data-reference-number'?: string }) {
    const number = Number(props['data-reference-number']);
    return number ? <ReferenceLink {...props} number={number} /> : <SmartLink {...props} />;
}

function ContentTable(props: ComponentProps<'table'>) {
    return <div className="content-table"><table {...props} /></div>;
}

// Root MDX provider (Next.js-style convention timber picks up). Routes every
// markdown link in MDX content — article bodies, standalone pages, and shared
// MDX imports — through SmartLink (timber's <Link>), so internal links get RSC
// client navigation while external ones pass through as plain <a>.
export function useMDXComponents(components: MDXComponents): MDXComponents {
    return {
        ...components,
        a: ContentLink,
        table: ContentTable,
    };
}
