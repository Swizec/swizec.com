export type ReferenceOccurrence = {
    id: number;
    top: number;
    bottom: number;
    height: number;
};

type LayoutOptions = {
    railTop: number;
    viewportTop: number;
    viewportBottom: number;
    gap?: number;
    activeId?: number | null;
};

export type ReferencePosition = { id: number; top: number; visible: boolean };

// All coordinates are viewport coordinates. Each citation occurrence gets
// its own card, even when several citations share one reference number.
// There is no scroll history: scrolling back restores the same attachment.
export function layoutReferenceCallouts(
    occurrences: readonly ReferenceOccurrence[],
    { railTop, viewportTop, viewportBottom, gap = 8, activeId }: LayoutOptions,
): ReferencePosition[] {
    const positions = new Map<number, ReferencePosition>();
    const candidates = viewportBottom > railTop
        ? occurrences
            .filter(({ top, bottom, height }) => bottom > viewportTop && top < viewportBottom && height > 0)
            .map((occurrence) => ({ ...occurrence, position: Math.max(occurrence.top, railTop) }))
            .sort((a, b) => a.top - b.top)
        : [];

    // Nearby citations share the well without covering each other. Preserve
    // their document order when several references occur on the same line.
    for (let i = 1; i < candidates.length; i++) {
        const previous = candidates[i - 1];
        candidates[i].position = Math.max(
            candidates[i].position,
            previous.position + previous.height + gap,
        );
    }

    // A card pins below the books until its citation approaches the top of
    // the screen. It then moves up behind the well's clipping edge; its
    // bottom reaches that edge exactly when the citation leaves the screen.
    // Working backwards keeps cards from overlapping while a group exits.
    for (let i = candidates.length - 1; i >= 0; i--) {
        const card = candidates[i];
        const releaseTop = railTop + card.bottom - viewportTop - card.height;
        const nextTop = i + 1 < candidates.length
            ? candidates[i + 1].position - card.height - gap
            : Infinity;
        card.position = Math.min(card.position, releaseTop, nextTop);
    }

    // Inspecting a source temporarily brings its whole card into the well,
    // including a card already sliding behind the upper clipping edge.
    // Its citation must still be in view. Pack neighboring cards around it
    // so this accessibility affordance never covers another source.
    const activeIndex = candidates.findIndex(({ id }) => id === activeId);
    if (activeIndex >= 0) {
        const active = candidates[activeIndex];
        active.position = Math.max(railTop, Math.min(active.position, viewportBottom - active.height));
        for (let i = activeIndex - 1; i >= 0; i--) {
            const card = candidates[i];
            card.position = Math.min(card.position, candidates[i + 1].position - card.height - gap);
        }
        for (let i = activeIndex + 1; i < candidates.length; i++) {
            const previous = candidates[i - 1];
            candidates[i].position = Math.max(candidates[i].position, previous.position + previous.height + gap);
        }
    }

    for (const card of candidates) {
        positions.set(card.id, {
            id: card.id,
            top: card.position,
            visible: card.position < viewportBottom && card.position + card.height > railTop,
        });
    }

    // Keep an entry for every measured occurrence so callers can hide cards
    // whose lines are out of view without retaining stale positions.
    return occurrences.map(({ id }) => positions.get(id) ?? { id, top: railTop, visible: false });
}
