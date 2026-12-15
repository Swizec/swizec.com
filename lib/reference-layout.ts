type ReferenceOccurrence = { top: number; height: number };

// Article-relative positions stay valid for the entire scroll. Each source
// starts on its own line or just below the previous source when crowded.
export function layoutReferenceCallouts(occurrences: readonly ReferenceOccurrence[], gap = 8): number[] {
    let nextTop = -Infinity;
    return occurrences.map(({ top, height }) => {
        const position = Math.max(top, nextTop);
        nextTop = position + (height > 0 ? height + gap : 0);
        return position;
    });
}
