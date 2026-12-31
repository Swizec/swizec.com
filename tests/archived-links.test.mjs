import assert from 'node:assert/strict';
import test from 'node:test';
import { archivedVersion, retiredPaths } from '../lib/archived-links.ts';
import { findSnapshot } from '../scripts/find-snapshot.mjs';

const original = 'http://www.paulgraham.com/makersschedule.html';
const source = '/blog/why-programmers-work-at-night-2/';
const timestamp = '20111219093911';
const snapshot = `https://web.archive.org/web/${timestamp}/${original}`;

test('a citation distinguishes linking date from capture date and retains the original', () => {
    assert.deepEqual(archivedVersion(original, source, '2011-12-15T00:00:00Z'), {
        linked: '2011-12-15', captured: '2011-12-19', original, snapshot,
    });
    assert.equal(archivedVersion(original, '/blog/another', '2020-01-01'), undefined);
    assert.equal(archivedVersion('https://example.org/code/styledButton/', source, '2011-12-15'), undefined);
});

test('each retired path replays the exact old host and path without user query parameters', () => {
    for (const [path, url] of retiredPaths) {
        assert.match(url, /^https:\/\/web\.archive\.org\/web\/\d{14}(?:im_)?\/https?:\/\/swizec\.com/);
        const original = new URL(url.split('/').slice(5).join('/'));
        assert.equal(original.hostname, 'swizec.com');
        assert.equal(original.pathname.replace(/\/$/, ''), path);
        assert.equal(archivedVersion(path+'?utm=test', source, '2009-01-01').snapshot, url);
    }
});

test('availability lookup is read-only, scoped to the right source and date', async () => {
    function lookup(url) {
        return findSnapshot(original, '2011-12-15', async api => {
            assert.equal(api.origin + api.pathname, 'https://archive.org/wayback/available');
            assert.equal(api.searchParams.get('timestamp'), '20111215');
            return Response.json({ archived_snapshots: { closest: { url, timestamp, status: '200', available: true } } });
        });
    }
    assert.equal(await lookup(snapshot.replace(/^https:/, 'http:')), snapshot);
    assert.equal(await lookup(snapshot + 'wrong'), undefined);
    assert.equal(await lookup(snapshot.replace('archive.org', 'example.com')), undefined);
    await assert.rejects(() => findSnapshot(original + '?token=fake', '2011-12-15'), /public/);
});
