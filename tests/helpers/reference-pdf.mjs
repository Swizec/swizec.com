import { deflateSync } from 'node:zlib';

const literal = (text) => `(${text.replace(/[\\()]/g, '\\$&')})`;
const unicode = (text) => `<feff${Buffer.from(text, 'utf16le').swap16().toString('hex')}>`;
const stream = (bytes, entries = '') => Buffer.concat([
    Buffer.from(`<< /Length ${bytes.length} ${entries} >>\nstream\n`), bytes, Buffer.from('\nendstream'),
]);

// Small generated PDFs exercise the actual parser, including xref offsets,
// compressed streams, and Unicode metadata. No network or fixture downloads.
export function createReferencePdf({ title, xmpTitle, heading = [], headingY = 740, body = true } = {}) {
    const text = [
        ...heading.map((line, i) => `BT /F1 24 Tf 50 ${headingY - i * 28} Td ${literal(line)} Tj ET`),
        ...(body ? Array.from({ length: 8 }, (_, i) => `BT /F1 11 Tf 50 ${620 - i * 15} Td ${literal('This is ordinary body text about the findings of the research paper.')} Tj ET`) : []),
    ].join('\n');
    const objects = [
        `<< /Type /Catalog /Pages 2 0 R${xmpTitle ? ' /Metadata 7 0 R' : ''} >>`,
        '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
        stream(deflateSync(Buffer.from(text)), '/Filter /FlateDecode'),
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
        title === undefined ? '<< >>' : `<< /Title ${unicode(title)} >>`,
    ];
    if (xmpTitle) {
        const xml = `<?xpacket begin="\uFEFF"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title><rdf:Alt><rdf:li xml:lang="x-default">${xmpTitle}</rdf:li></rdf:Alt></dc:title></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;
        objects.push(stream(deflateSync(Buffer.from(xml)), '/Type /Metadata /Subtype /XML /Filter /FlateDecode'));
    }
    const chunks = [Buffer.from('%PDF-1.7\n')];
    const offsets = [0];
    for (let i = 0; i < objects.length; i++) {
        offsets.push(chunks.reduce((size, chunk) => size + chunk.length, 0));
        chunks.push(Buffer.from(`${i + 1} 0 obj\n`), Buffer.from(objects[i]), Buffer.from('\nendobj\n'));
    }
    const xref = chunks.reduce((size, chunk) => size + chunk.length, 0);
    chunks.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF`));
    return new Uint8Array(Buffer.concat(chunks));
}

