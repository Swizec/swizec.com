import { siteFeed } from '../../lib/rss-route';

export function GET(): Promise<Response> {
    return siteFeed();
}
