import { waitUntil, type RouteContext } from '@timber-js/app/server';
import { allPages } from 'content-collections';
import { sparkjoyClientKey } from '../../lib/sparkjoy-rate-limit';
import { articleTargets, receiveMention } from '../../lib/webmention';
import { allowMention, recordMention } from '../../lib/webmention-store';
import redirects from '../../static/_redirects?raw';

const canonical = articleTargets(allPages, redirects);

export async function POST({ req }: RouteContext): Promise<Response> {
    if (process.env.WEBMENTION_ENABLED !== '1' || !process.env.POSTGRES_URL) {
        return new Response(null, { status: 404 });
    }
    return receiveMention(req, {
        canonical, waitUntil,
        allow: () => allowMention(sparkjoyClientKey(req.headers)),
        record: recordMention,
    });
}
