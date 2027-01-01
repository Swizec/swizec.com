import discovered from '../pages/blog/syndication.json';
import { networkName, syndicationLinks } from '../lib/syndication';

const shares = new Map<string, string[]>(Object.entries(discovered));

export function SyndicationLinks({ path, urls }: { path: string; urls?: readonly string[] }) {
    const copies = syndicationLinks(shares.get(path) ?? [], urls);
    if (!copies.length) return null;
    const labels = copies.map(networkName);

    return (
        <p>
            Also posted on{' '}
            {copies.map((url, index) => {
                const name = labels[index];
                const number = labels.slice(0, index + 1).filter(label => label === name).length;
                return (
                    <span key={url}>
                        {index > 0 && ' · '}
                        <a className="u-syndication" rel="syndication" href={url}>
                            {name}{labels.indexOf(name) !== labels.lastIndexOf(name) && ` ${number}`}
                        </a>
                    </span>
                );
            })}
        </p>
    );
}
