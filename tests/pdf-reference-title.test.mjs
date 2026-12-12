import assert from 'node:assert/strict';
import test from 'node:test';
import { createReferencePdf as pdf } from './helpers/reference-pdf.mjs';
import { extractPdfReferenceTitle } from '../lib/pdf-reference-title.ts';

test('PDF Info titles decode Unicode and win over first-page fallback', async () => {
    assert.equal(await extractPdfReferenceTitle(pdf({ title: 'Café — research & practice', heading: ['A different visible heading'] })), 'Café — research & practice');
    assert.equal(await extractPdfReferenceTitle(pdf({ title: 'Template Metaprogramming in Practice' })), 'Template Metaprogramming in Practice');
});

test('compressed XMP titles take precedence and decode XML entities', async () => {
    assert.equal(await extractPdfReferenceTitle(pdf({ title: 'Info title', xmpTitle: 'Étude &amp; research' })), 'Étude & research');
    const title = 'A useful title from the source paper';
    assert.equal(await extractPdfReferenceTitle(pdf({ title, xmpTitle: title + title })), title);
});

test('missing and junk metadata fall back to a prominent multiline first-page heading', async () => {
    const heading = ['The Impact of Code Review Coverage', 'and Participation on Software Quality'];
    for (const title of [undefined, '', 'IEEE Paper Template in A4 (V1)', 'Microsoft Word - draft.doc', 'full-issue', 'Untitled', 'article.pdf']) {
        assert.equal(await extractPdfReferenceTitle(pdf({ title, heading })), heading.join(' '), String(title));
    }
});

test('ordinary body text is not guessed to be a document title', async () => {
    assert.equal(await extractPdfReferenceTitle(pdf()), undefined);
    assert.equal(await extractPdfReferenceTitle(pdf({ title: 'Untitled', body: false })), undefined);
    assert.equal(await extractPdfReferenceTitle(pdf({ heading: ['A large heading near the page bottom'], headingY: 350 })), undefined);
});

test('a heading that starts near the top is not truncated at the top-region boundary', async () => {
    const heading = ['The Impact of Component Modularity', 'on Design Evolution:', 'Evidence from the Software Industry'];
    assert.equal(await extractPdfReferenceTitle(pdf({ heading, headingY: 520 })), heading.join(' '));
});

test('malformed PDF data preserves the authored-title fallback', async () => {
    assert.equal(await extractPdfReferenceTitle(new Uint8Array()), undefined);
    assert.equal(await extractPdfReferenceTitle(new TextEncoder().encode('%PDF-1.7\nnot a document')), undefined);
});

test('aborted parsing settles without affecting subsequent documents', async () => {
    assert.equal(await extractPdfReferenceTitle(pdf({ title: 'Useful document title' }), AbortSignal.abort()), undefined);
    const controller = new AbortController();
    const pending = extractPdfReferenceTitle(pdf({ heading: ['A useful source document title'] }), controller.signal);
    controller.abort();
    assert.equal(await pending, undefined);
    assert.equal(await extractPdfReferenceTitle(pdf({ title: 'A later document title' })), 'A later document title');
});
