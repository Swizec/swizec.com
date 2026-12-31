import avatar from '../app/assets/swizec-byline.jpg';
import { SmartLink } from './link';

export function Byline({ published, permalink }: { published?: string; permalink?: string }) {
    const date = published && (
        <time className="dt-published" dateTime={published}>
            {new Date(published).toLocaleDateString('en-US', {
                year: 'numeric',
                month: 'long',
                day: 'numeric',
                timeZone: 'UTC',
            })}
        </time>
    );
    return (
        <div className="byline">
            <img src={avatar} alt="Swizec Teller" width={44} height={44} />
            <div>
                <span className="byline-name">
                    <SmartLink className={permalink ? "p-author h-card" : undefined} href="/about" rel="author">
                        Swizec Teller
                    </SmartLink>
                </span>
                <span className="byline-meta">
                    {date && permalink ? <a className="u-url" href={permalink}>{date}</a> : date || 'A geek with a hat'}
                </span>
            </div>
        </div>
    );
}
