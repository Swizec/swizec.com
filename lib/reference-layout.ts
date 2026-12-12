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
};

export type ReferencePosition = { id: number; top: number; clipTop: number; visible: boolean };

// All coordinates are viewport coordinates. Each citation occurrence gets
// its own card, even when several citations share one reference number.
// There is no scroll history: scrolling back restores the same attachment.
export function layoutReferenceCallouts(
    occurrences: readonly ReferenceOccurrence[],
    { railTop, viewportTop, viewportBottom, gap = 8 }: LayoutOptions,
): ReferencePosition[] {
    const positions = new Map<number, ReferencePosition>();
    let nextTop = railTop;

    // Pack in document order, including sources outside the viewport. A
    // later citation can never move an earlier source when it enters view.
    // Only the portion of a card that remains visible reserves space: its
    // footprint and trailing gap collapse continuously as its line exits.
    for (const card of [...occurrences].sort((a, b) => a.top - b.top)) {
        const height = Math.max(0, card.height);
        const visibleHeight = Math.max(0, Math.min(height, card.bottom - viewportTop));
        const slotTop = Math.max(card.top, railTop, nextTop);
        const clipTop = height - visibleHeight;
        const top = slotTop - clipTop;

        positions.set(card.id, {
            id: card.id,
            top,
            clipTop,
            visible: viewportBottom > railTop
                && card.bottom > viewportTop
                && card.top < viewportBottom
                && visibleHeight > 0
                && slotTop < viewportBottom,
        });
        nextTop = slotTop + visibleHeight + Math.min(gap, visibleHeight);
    }

    // The actual card keeps its measured height. The caller translates it
    // to `top` and clips `clipTop` pixels from its upper edge, allowing its
    // tail to scroll away without overlapping the preceding visible card.
    return occurrences.map(({ id }) => positions.get(id)!);
}
