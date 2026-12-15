import assert from 'node:assert/strict';
import test from 'node:test';
import { layoutReferenceCallouts } from '../lib/reference-layout.ts';

const options = { railTop: 340, viewportBottom: 800 };
const citation = (top, { id = 1, height = 100 } = {}) => ({ id, top, bottom: top + 24, height });
const position = (top) => layoutReferenceCallouts([citation(top)], options)[0];
const scrollTo = (items, scroll) => items.map((item) => ({ ...item, top: item.top - scroll, bottom: item.bottom - scroll }));

test('a source stays attached to its line as it scrolls behind the banner border', () => {
    assert.deepEqual(position(600), { id: 1, top: 600, clipTop: 0, visible: true });
    assert.deepEqual(position(500), { id: 1, top: 500, clipTop: 0, visible: true });
    assert.deepEqual(position(350), { id: 1, top: 350, clipTop: 0, visible: true });
    assert.deepEqual(position(340), { id: 1, top: 340, clipTop: 0, visible: true });
    assert.deepEqual(position(330), { id: 1, top: 330, clipTop: 10, visible: true });
    assert.deepEqual(position(300), { id: 1, top: 300, clipTop: 40, visible: true });
    assert.deepEqual(position(240), { id: 1, top: 240, clipTop: 100, visible: false });
    assert.equal(position(200).visible, false, 'the source is gone above the banner, even while its line is on screen');
    assert.equal(position(800).visible, false, 'sources below the viewport do not appear early');
});

test('same-line and nearby sources keep their visible portions separated', () => {
    const initial = [citation(600, { id: 1 }), citation(600, { id: 2 }), citation(640, { id: 3, height: 80 })];
    for (let scroll = 0; scroll < 650; scroll++) {
        const occurrences = scrollTo(initial, scroll);
        const placed = layoutReferenceCallouts(occurrences, options);
        const visible = placed.filter(({ visible }) => visible);
        for (let i = 1; i < visible.length; i++) {
            const previous = visible[i - 1];
            const previousHeight = occurrences.find(({ id }) => id === previous.id).height;
            assert.ok(visible[i].top + visible[i].clipTop >= previous.top + previousHeight,
                `visible cards overlap at scroll ${scroll}`);
        }
    }
});

test('future citations never push an earlier source away from its line', () => {
    const first = citation(700, { id: 1 });
    const future = Array.from({ length: 8 }, (_, i) => citation(730 + i * 30, { id: i + 2 }));
    const combined = layoutReferenceCallouts([first, ...future], options);
    assert.deepEqual(combined[0], layoutReferenceCallouts([first], options)[0]);
    assert.equal(combined[0].top, first.top);

    // Sources enter the viewport one by one. None can pull an already
    // visible predecessor upwards to make room for itself.
    for (let count = 1; count <= future.length; count++) {
        const prefix = layoutReferenceCallouts([first, ...future.slice(0, count)], options);
        assert.deepEqual(prefix[0], combined[0]);
    }
});

test('crowded source positions remain continuous as lines enter and leave the viewport', () => {
    const bounds = { railTop: 300, viewportBottom: 704 };
    const initial = Array.from({ length: 9 }, (_, i) => citation(500 + i * 30, { id: i + 1 }));
    const epsilon = 0.001;

    // The former backward-packing implementation moved visible cards 79px
    // on a 1px scroll at offsets 7 and 37 as new citations entered view.
    for (let scroll = 0; scroll < 800; scroll++) {
        const before = layoutReferenceCallouts(scrollTo(initial, scroll - epsilon), bounds);
        const after = layoutReferenceCallouts(scrollTo(initial, scroll + epsilon), bounds);
        for (let i = 0; i < after.length; i++) {
            if (!before[i].visible && !after[i].visible) continue;
            assert.ok(Math.abs(after[i].top - before[i].top) < 0.1,
                `source ${i + 1} jumps at scroll ${scroll}`);
            assert.ok(Math.abs(after[i].clipTop - before[i].clipTop) < 0.1);
        }
    }
    for (const scroll of [7, 37]) {
        const before = layoutReferenceCallouts(scrollTo(initial, scroll - 1), bounds);
        const after = layoutReferenceCallouts(scrollTo(initial, scroll), bounds);
        for (let i = 0; i < after.length; i++) {
            if (before[i].visible && after[i].visible) {
                assert.ok(Math.abs(after[i].top - before[i].top) <= 1);
            }
        }
    }
});

test('crowded cards keep their line-relative offsets as earlier cards leave the well', () => {
    const initial = [citation(450, { id: 1 }), citation(470, { id: 2 }), citation(540, { id: 3 })];
    const original = layoutReferenceCallouts(initial, options);
    for (const scroll of [50, 110, 140, 210, 300, 600]) {
        const moved = layoutReferenceCallouts(scrollTo(initial, scroll), options);
        moved.forEach((card, index) => {
            assert.equal(card.top, original[index].top - scroll, `source ${card.id} detached at scroll ${scroll}`);
        });
    }
});

test('reverse scrolling restores the same layout without mutating citation rectangles', () => {
    const occurrences = [citation(450, { id: 1 }), citation(700, { id: 2 })];
    const original = layoutReferenceCallouts(occurrences, options);
    const scrolled = scrollTo(occurrences, 500);
    const placed = layoutReferenceCallouts(scrolled, options);
    assert.equal(placed[0].visible, false);
    assert.deepEqual(placed[1], layoutReferenceCallouts([scrolled[1]], options)[0], 'distant sources keep their own line position');
    assert.deepEqual(layoutReferenceCallouts(occurrences, options), original);
    assert.deepEqual(original.map(({ top }) => top), [450, 700]);
    assert.deepEqual(occurrences, [citation(450, { id: 1 }), citation(700, { id: 2 })], 'layout does not mutate rectangles');
});

test('short viewports and unmeasured cards cannot create phantom sources', () => {
    const short = { railTop: 340, viewportBottom: 400 };
    assert.equal(layoutReferenceCallouts([citation(370)], short)[0].visible, true);
    assert.equal(layoutReferenceCallouts([citation(370)], { ...short, viewportBottom: 340 })[0].visible, false);
    assert.equal(layoutReferenceCallouts([citation(370, { height: 0 })], short)[0].visible, false);
});
