export type ReferenceOccurrence = {
    id: number;
    top: number;
    bottom: number;
    height: number;
};

type LayoutOptions = {
    railTop: number;
    viewportBottom: number;
    gap?: number;
};

export type ReferencePosition = { id: number; top: number; clipTop: number; visible: boolean };

// All coordinates are viewport coordinates. Each citation occurrence gets
// its own card, even when several citations share one reference number.
// There is no scroll history: scrolling back restores the same attachment.
export function layoutReferenceCallouts(
    occurrences: readonly ReferenceOccurrence[],
    { railTop, viewportBottom, gap = 8 }: LayoutOptions,
): ReferencePosition[] {
    const positions = new Map<number, ReferencePosition>();
    let nextTop = -Infinity;

    // Pack in document order without clamping positions to the well. Keeping
    // full footprints, even outside the well, makes every card move exactly
    // with its citation instead of pinning or repacking beneath the books.
    for (const card of [...occurrences].sort((a, b) => a.top - b.top)) {
        const height = Math.max(0, card.height);
        const top = Math.max(card.top, nextTop);
        const clipTop = Math.max(0, Math.min(height, railTop - top));

        positions.set(card.id, {
            id: card.id,
            top,
            clipTop,
            visible: viewportBottom > railTop
                && height > clipTop
                && top < viewportBottom,
        });
        nextTop = top + height + (height > 0 ? gap : 0);
    }

    // Treat the well's top border as the screen edge: clip a card as it
    // scrolls underneath, without changing its position relative to the text.
    return occurrences.map(({ id }) => positions.get(id)!);
}
