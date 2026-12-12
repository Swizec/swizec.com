type PositionedText = { text: string; x: number; y: number; width: number; size: number };

function usefulTitle(value: unknown): string | undefined {
    if (typeof value !== 'string') return;
    const title = value.replace(/[\u0000-\u001f\u007f\ufeff]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!title || title.length > 300 || !/\p{L}/u.test(title)) return;
    if (/^(?:untitled(?:\s*\d+)?|no title|title|document\s*\d*|full[-_ ]issue|powerpoint presentation|presentation\s*\d*)$/i.test(title)) return;
    if (/\b(?:paper|article|manuscript) template\b|^template$|^microsoft (?:word|powerpoint)\b|\.(?:pdf|docx?|pptx?|tex|indd|qxd)$/i.test(title)) return;
    return title;
}

function firstPageHeading(items: PositionedText[], pageHeight: number): string | undefined {
    if (!items.length || items.length > 10_000) return;

    // Body text dominates a character-weighted median, even when PDF text
    // runs split a heading into many separately positioned words or glyphs.
    const bySize = [...items].sort((a, b) => a.size - b.size);
    const halfway = bySize.reduce((sum, item) => sum + item.text.length, 0) / 2;
    let weight = 0;
    const bodySize = bySize.find((item) => (weight += item.text.length) >= halfway)!.size;
    const topItems = items.filter(({ y }) => y >= 0 && y <= pageHeight * 0.4);
    const largest = topItems.reduce((size, item) => Math.max(size, item.size), 0);
    if (largest < 14 || largest < bodySize * 1.25) return;

    // Only a prominent, contiguous heading near the top is a safe fallback.
    // Do not turn an arbitrary opening sentence into a title. Smaller
    // subtitles, author names, running headers, and body copy are excluded.
    const heading = items.filter(({ size, y }) => y >= 0 && size >= largest * 0.92)
        .sort((a, b) => Math.abs(a.y - b.y) <= largest * 0.2 ? a.x - b.x : a.y - b.y);
    const lines: { y: number; text: string; endX: number }[] = [];
    for (const item of heading) {
        const line = lines[lines.length - 1];
        if (line && Math.abs(item.y - line.y) <= largest * 0.2) {
            // Preserve glyph runs within a word while recovering spaces
            // between words whose spacing exists only in PDF coordinates.
            const space = item.x - line.endX > largest * 0.15 ? ' ' : '';
            line.text += `${space}${item.text}`;
            line.endX = item.x + item.width;
        } else {
            if (line && item.y - line.y > largest * 1.8) break;
            lines.push({ y: item.y, text: item.text, endX: item.x + item.width });
        }
        if (lines.length > 8) return;
    }
    const title = usefulTitle(lines.map(({ text }) => text).join(' '));
    return title && title.length >= 12 && title.split(/\s+/).length >= 3 ? title : undefined;
}

/** Parse bounded PDF bytes on the server; this function never fetches URLs. */
export async function extractPdfReferenceTitle(data: Uint8Array, signal?: AbortSignal): Promise<string | undefined> {
    if (signal?.aborted || data.length < 5) return;
    let loadingTask: { destroy: () => Promise<void> } | undefined;
    let destroyed: Promise<void> | undefined;
    const destroy = () => destroyed ??= loadingTask?.destroy().catch(() => {});
    let onAbort: (() => void) | undefined;
    const aborted = new Promise<undefined>((resolve) => {
        onAbort = () => { void destroy(); resolve(undefined); };
        signal?.addEventListener('abort', onAbort, { once: true });
    });

    const read = async () => {
        // The serverless PDF.js build contains no renderer/canvas import or
        // eval-based font compilation. Keep it out of article client bundles.
        const { getResolvedPDFJS } = await import('unpdf');
        const { getDocument } = await getResolvedPDFJS();
        if (signal?.aborted) return;
        const options = {
            data: new Uint8Array(data),
            isEvalSupported: false,
            useSystemFonts: false,
            disableFontFace: true,
            useWorkerFetch: false,
            useWasm: false,
            isOffscreenCanvasSupported: false,
            isImageDecoderSupported: false,
            enableXfa: false,
            disableRange: true,
            disableStream: true,
            disableAutoFetch: true,
            verbosity: 0,
        };
        const task = getDocument(options);
        loadingTask = task;
        const pdf = await task.promise;
        if (signal?.aborted) return;
        const { info, metadata } = await pdf.getMetadata();
        const infoTitle = usefulTitle((info as { Title?: unknown }).Title);
        const xmpTitle = usefulTitle(metadata?.get('dc:title'));
        // Some producers concatenate duplicate XMP alternatives. The Info
        // value lets us recognize that without altering a legitimate title.
        const title = infoTitle && xmpTitle?.split(infoTitle).join('').trim() === ''
            ? infoTitle : xmpTitle ?? infoTitle;
        if (title || signal?.aborted) return signal?.aborted ? undefined : title;

        const page = await pdf.getPage(1);
        const viewport = page.getViewport({ scale: 1 });
        const content = await page.getTextContent();
        if (signal?.aborted) return;
        const items = content.items.flatMap((item): PositionedText[] => {
            if (!('str' in item) || !item.str.trim() || item.dir === 'ttb') return [];
            const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
            const size = Math.hypot(item.transform[2], item.transform[3]);
            return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(size) && size > 0
                ? [{ text: item.str, x, y, width: item.width, size }] : [];
        });
        return firstPageHeading(items, viewport.height);
    };

    try {
        return await Promise.race([read(), aborted]);
    } catch {
        // Missing, encrypted, malformed, or unsupported documents retain the
        // authored link text, just like an unavailable HTML source.
        return;
    } finally {
        if (onAbort) signal?.removeEventListener('abort', onAbort);
        await destroy();
    }
}
