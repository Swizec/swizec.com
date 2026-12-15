import assert from 'node:assert/strict';
import test from 'node:test';
import { layoutReferenceCallouts } from '../lib/reference-layout.ts';

const citation = (top, height = 100) => ({ top, height });

test('isolated references start on their citation lines, including fractional positions', () => {
    assert.deepEqual(layoutReferenceCallouts([]), []);
    assert.deepEqual(layoutReferenceCallouts([citation(30.25), citation(250)]), [30.25, 250]);
});

test('same-line and nearby sources keep separate places in reading order', () => {
    const items = [citation(600), citation(600), citation(640, 80), citation(910)];
    assert.deepEqual(layoutReferenceCallouts(items), [600, 708, 816, 910]);
    assert.deepEqual(layoutReferenceCallouts(items, 0), [600, 700, 800, 910]);
});

test('future citations never push an earlier source away from its line', () => {
    const initial = [citation(700), citation(730)];
    const future = Array.from({ length: 8 }, (_, i) => citation(745 + i * 30));
    const combined = layoutReferenceCallouts([...initial, ...future]);
    assert.deepEqual(combined.slice(0, 2), layoutReferenceCallouts(initial));
    assert.equal(combined[0], 700);
});

test('crowded cards can move as a single list across the banner and viewport boundaries', () => {
    const items = Array.from({ length: 9 }, (_, i) => citation(500 + i * 30));
    const original = layoutReferenceCallouts(items);
    // Scrolling must be equivalent to one translation, even for cards
    // entirely above the well. No repacking as earlier cards leave.
    for (const offset of [7, 37, 100, 450, 700, 1200, 600, 0]) {
        const moved = items.map(({ top, height }) => citation(top - offset, height));
        assert.deepEqual(layoutReferenceCallouts(moved), original.map(top => top - offset));
    }
});

test('a title wrapping onto another line only moves the necessary following rows', () => {
    const items = [citation(250, 70), citation(340), citation(620)];
    assert.deepEqual(layoutReferenceCallouts(items), [250, 340, 620]);
    assert.deepEqual(layoutReferenceCallouts([citation(250, 104), ...items.slice(1)]), [250, 362, 620]);
    assert.deepEqual(items, [citation(250, 70), citation(340), citation(620)]);
});

test('unmeasured cards do not introduce phantom spacing', () => {
    assert.deepEqual(layoutReferenceCallouts([citation(160, 0), citation(160), citation(161)]), [160, 160, 268]);
});
