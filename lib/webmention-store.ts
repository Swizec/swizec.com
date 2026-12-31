import { createHash } from 'node:crypto';
import { sql } from '@vercel/postgres';

type Query = (
    strings: TemplateStringsArray,
    ...values: (string | number)[]
) => Promise<{ rows: Record<string, unknown>[] }>;

const digest = (value: string) => createHash('sha256').update(value).digest('hex');

// Only called by the explicit setup command. Requests never run DDL.
export async function setupMentions(query: Query = sql): Promise<void> {
    await query`
        CREATE TABLE IF NOT EXISTS webmentions (
            source_digest text NOT NULL,
            source_host text NOT NULL,
            target_url text NOT NULL,
            created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
            last_seen_at timestamptz NOT NULL DEFAULT statement_timestamp(),
            PRIMARY KEY (source_digest, target_url)
        )
    `;
    await query`
        CREATE INDEX IF NOT EXISTS webmentions_last_seen_at_idx ON webmentions (last_seen_at)
    `;
    await query`
        CREATE TABLE IF NOT EXISTS webmention_rate_limits (
            window_id bigint NOT NULL,
            bucket_key text NOT NULL,
            hits integer NOT NULL CHECK (hits > 0),
            PRIMARY KEY (window_id, bucket_key)
        )
    `;
}

// The receiver supplies verified URLs. Never pass a source path, query, or
// response body to Postgres. A verified retraction removes exactly one pair.
export async function recordMention(
    source: string,
    target: string,
    active: boolean,
    query: Query = sql,
): Promise<void> {
    const from = new URL(source);
    const sourceDigest = digest(from.href);
    const to = new URL(target);
    const targetUrl = to.origin + to.pathname;
    if (!active) {
        await query`
            DELETE FROM webmentions
            WHERE source_digest = ${sourceDigest} AND target_url = ${targetUrl}
        `;
        return;
    }
    await query`
        INSERT INTO webmentions (source_digest, source_host, target_url)
        VALUES (${sourceDigest}, ${from.hostname}, ${targetUrl})
        ON CONFLICT (source_digest, target_url) DO UPDATE
        SET last_seen_at = GREATEST(webmentions.last_seen_at, EXCLUDED.last_seen_at)
    `;
}

// One statement reserves both quotas before fetching a remote page. The
// per-client gate runs first so a throttled sender cannot drain the global
// budget. Once full, the global gate also stops creating new client rows.
export async function allowMention(client: string, query: Query = sql): Promise<boolean> {
    if (!client.trim()) throw new Error('Missing Webmention client key');
    const key = digest('webmention:' + client);
    const { rows } = await query`
        WITH current_window AS (
            SELECT floor(extract(epoch FROM statement_timestamp()) / 600)::bigint AS id
        ), client_hit AS (
            INSERT INTO webmention_rate_limits AS limits (window_id, bucket_key, hits)
            SELECT id, ${key}, 1 FROM current_window
            WHERE NOT EXISTS (
                SELECT 1 FROM webmention_rate_limits
                WHERE window_id = id AND bucket_key = 'global' AND hits >= 100
            )
            ON CONFLICT (window_id, bucket_key) DO UPDATE SET hits = limits.hits + 1
            WHERE limits.hits < 10
            RETURNING window_id
        ), global_hit AS (
            INSERT INTO webmention_rate_limits AS limits (window_id, bucket_key, hits)
            SELECT window_id, 'global', 1 FROM client_hit
            ON CONFLICT (window_id, bucket_key) DO UPDATE SET hits = limits.hits + 1
            WHERE limits.hits < 100
            RETURNING 1
        ), cleanup AS (
            DELETE FROM webmention_rate_limits
            WHERE (window_id, bucket_key) IN (
                SELECT window_id, bucket_key FROM webmention_rate_limits
                WHERE window_id < (SELECT id FROM current_window)
                ORDER BY window_id, bucket_key LIMIT 100 FOR UPDATE SKIP LOCKED
            )
        )
        SELECT EXISTS (SELECT 1 FROM global_hit) AS allowed
    `;
    if (typeof rows[0]?.allowed !== 'boolean') throw new Error('Invalid Webmention rate-limit result');
    return rows[0].allowed;
}

export async function mentionReport(query: Query = sql) {
    const { rows } = await query`
        SELECT count(*)::integer AS pairs,
               count(DISTINCT target_url)::integer AS targets,
               count(DISTINCT source_host)::integer AS hosts
        FROM webmentions
        WHERE last_seen_at >= statement_timestamp() - interval '30 days'
    `;
    const { pairs, targets, hosts } = rows[0];
    if (typeof pairs !== 'number' || typeof targets !== 'number' || typeof hosts !== 'number') {
        throw new Error('Invalid Webmention counts');
    }
    return { pairs, targets, hosts };
}
