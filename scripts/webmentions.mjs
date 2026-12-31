import { pathToFileURL } from 'node:url';
import { sql } from '@vercel/postgres';
import { mentionReport, setupMentions } from '../lib/webmention-store.ts';

export async function webmentions(args, query = sql) {
    if (args.length === 1 && args[0] === '--setup') {
        await setupMentions(query);
        return 'Webmention storage is ready.';
    }
    if (args.length) throw new Error('Usage: node scripts/webmentions.mjs [--setup]');
    const { pairs, targets, hosts } = await mentionReport(query);
    return `Webmentions verified in the last 30 days\nActive pairs: ${pairs}\nDistinct articles: ${targets}\nSource hosts: ${hosts}`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    if (!process.env.POSTGRES_URL) {
        console.error('POSTGRES_URL is required.');
        process.exitCode = 1;
    } else {
        try {
            try {
                console.log(await webmentions(process.argv.slice(2)));
            } finally {
                await sql.end();
            }
        } catch {
            // Provider errors can contain the connection string or query.
            console.error('Webmention command failed. Check POSTGRES_URL and run node scripts/webmentions.mjs --setup before reporting.');
            process.exitCode = 1;
        }
    }
}
