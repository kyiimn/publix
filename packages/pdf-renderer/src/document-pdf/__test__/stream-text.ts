import { PDFArray, PDFName, PDFRawStream, PDFStream, decodePDFRawStream, type PDFDocument } from 'pdf-lib';

/**
 * Decodes a single `pdf-lib` content stream into a Latin-1 operator string.
 *
 * @param stream - Raw or encoded PDF content stream.
 * @returns Decoded Latin-1 content string.
 * @throws {Error} Propagates `decodePDFRawStream` errors on malformed compressed streams.
 */
export const decodePdfStreamText = (stream: PDFStream): string => {
  if (stream instanceof PDFRawStream) {
    if (stream.dict.lookup(PDFName.of('Filter')) !== undefined) {
      return Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1');
    }
    return Buffer.from(stream.contents).toString('latin1');
  }
  return Buffer.from(stream.getContents()).toString('latin1');
};

/**
 * Concatenates all decoded content streams for a page in a `PDFDocument`.
 *
 * @param doc - Owning `PDFDocument`.
 * @param pageIndex - Zero-based page index (defaults to `0`).
 * @returns Combined Latin-1 content stream text joined by newlines.
 * @throws {Error} Propagates stream decoding errors on malformed compressed streams.
 */
export const readPageContentText = (doc: PDFDocument, pageIndex = 0): string => {
  const contents = doc.getPage(pageIndex).node.Contents();
  const chunks: string[] = [];
  if (contents instanceof PDFArray) {
    for (let i = 0; i < contents.size(); i++) {
      const item = doc.context.lookup(contents.get(i));
      if (item instanceof PDFStream) chunks.push(decodePdfStreamText(item));
    }
  } else if (contents instanceof PDFStream) {
    chunks.push(decodePdfStreamText(contents));
  }
  return chunks.join('\n');
};
