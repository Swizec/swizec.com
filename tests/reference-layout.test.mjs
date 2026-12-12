import assert from 'node:assert/strict';
import test from 'node:test';
import { layoutReferenceCallouts } from '../lib/reference-layout.ts';

const options = { railTop: 340, viewportTop: 64, viewportBottom: 800 };
const citation = (top, { id = 1, height = 100 } = {}) => ({ id, top, bottom: top + 24, height });
const position = (top) => layoutReferenceCallouts([citation(top)], options)[0];

test('a source follows its line, pins below the books, then scrolls away as the line exits', () => {
    assert.deepEqual(position(600), { id: 1, top: 600, visible: true });
    assert.deepEqual(position(500), { id: 1, top: 500, visible: true });
    assert.deepEqual(position(300), { id: 1, top: 340, visible: true });
    assert.deepEqual(position(200), { id: 1, top: 340, visible: true });

    const leaving = position(100);
    assert.equal(leaving.top, 300);
    assert.equal(leaving.visible, true, 'the lower portion remains visible below the clipping edge');
    assert.equal(position(40).visible, false, 'the source is gone when its line leaves the viewport');
    assert.equal(position(800).visible, false, 'sources below the viewport do not appear early');
});

test('same-line and nearby sources do not overlap while attached, pinned, or leaving', () => {
    const initial = [citation(600, { id: 1 }), citation(600, { id: 2 }), citation(640, { id: 3, height: 80 })];
    for (const scroll of [0, 150, 300, 400, 450, 500]) {
        const occurrences = initial.map((item) => ({ ...item, top: item.top - scroll, bottom: item.bottom - scroll }));
        const placed = layoutReferenceCallouts(occurrences, options);
        for (let i = 1; i < placed.length; i++) {
            assert.ok(placed[i].top >= placed[i - 1].top + occurrences[i - 1].height + 8);
        }
    }
    const sameLineExit = layoutReferenceCallouts([citation(40, { id: 1 }), citation(40, { id: 2 })], options);
    assert.ok(sameLineExit.every(({ visible }) => !visible));
});

test('separate occurrences retain separate positions and reverse scrolling restores them', () => {
    const occurrences = [citation(450, { id: 1 }), citation(700, { id: 2 })];
    const original = layoutReferenceCallouts(occurrences, options);
    const scrolled = occurrences.map((item) => ({ ...item, top: item.top - 500, bottom: item.bottom - 500 }));
    assert.equal(layoutReferenceCallouts(scrolled, options)[0].visible, false);
    assert.deepEqual(layoutReferenceCallouts(occurrences, options), original);
    assert.deepEqual(original.map(({ top }) => top), [450, 700]);
    assert.deepEqual(occurrences, [citation(450, { id: 1 }), citation(700, { id: 2 })], 'layout does not mutate measured rectangles');
});

test('expired lines do not reserve space and a focused visible source can be brought above the bottom edge', () => {
    const occurrences = [citation(20, { id: 1 }), citation(740, { id: 2 }), citation(750, { id: 3 })];
    const withoutFocus = layoutReferenceCallouts(occurrences, options);
    assert.equal(withoutFocus[0].visible, false);
    assert.equal(withoutFocus[2].visible, false);

    const focused = layoutReferenceCallouts(occurrences, { ...options, activeId: 3 });
    assert.equal(focused[2].top, 700);
    assert.equal(focused[2].visible, true);
    assert.ok(focused[1].top + occurrences[1].height + 8 <= focused[2].top);
    assert.equal(layoutReferenceCallouts(occurrences, { ...options, activeId: 1 })[0].visible, false);
});

test('short viewports clip cards without inventing space below the book banners', () => {
    const short = { railTop: 340, viewportTop: 64, viewportBottom: 400 };
    const occurrences = [citation(370)];
    const [visible] = layoutReferenceCallouts(occurrences, { ...short, activeId: 1 });
    assert.equal(visible.top, 340);
    assert.equal(visible.visible, true);
    assert.equal(layoutReferenceCallouts(occurrences, { ...short, viewportBottom: 340 })[0].visible, false);
});

test('hovering a source that is leaving reveals the full card without overlap or keeping expired sources', () => {
    const occurrences = [citation(90, { id: 1 }), citation(100, { id: 2 }), citation(110, { id: 3 })];
    const normal = layoutReferenceCallouts(occurrences, options);
    assert.ok(normal[1].top < options.railTop, 'the middle source is already sliding behind the books');

    const active = layoutReferenceCallouts(occurrences, { ...options, activeId: 2 });
    assert.deepEqual(active[1], { id: 2, top: options.railTop, visible: true });
    assert.ok(active[0].top + occurrences[0].height + 8 <= active[1].top);
    assert.ok(active[1].top + occurrences[1].height + 8 <= active[2].top);
    assert.deepEqual(layoutReferenceCallouts(occurrences, options), normal, 'leaving the source restores its normal position');

    const expired = occurrences.map((item) => ({ ...item, top: item.top - 100, bottom: item.bottom - 100 }));
    assert.ok(layoutReferenceCallouts(expired, { ...options, activeId: 2 }).every(({ visible }) => !visible));
});
