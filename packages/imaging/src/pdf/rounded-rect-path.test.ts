import { PDFArray, PDFContentStream, PDFDocument, type PDFPage } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { buildRoundedRectPdfPathOps } from './rounded-rect-path.js';

const readPageOps = (page: PDFPage): string[] => {
  const contents = page.node.Contents();
  if (!contents) return [];
  const streams: PDFContentStream[] = [];
  if (contents instanceof PDFArray) {
    for (let i = 0; i < contents.size(); i += 1) {
      const el = contents.lookup(i);
      if (el instanceof PDFContentStream) streams.push(el);
    }
  } else if (contents instanceof PDFContentStream) {
    streams.push(contents);
  }
  return streams
    .flatMap((s) => s.getContentsString().split('\n'))
    .map((l) => l.trim())
    .filter(Boolean);
};

describe('buildRoundedRectPdfPathOps (Patch 42 / PDF-B3)', () => {
  it('returns empty operators for non-finite or non-positive bounds', () => {
    const r = { tl: 10, tr: 10, br: 10, bl: 10 };
    expect(buildRoundedRectPdfPathOps(Number.NaN, 0, 100, 50, r)).toEqual([]);
    expect(buildRoundedRectPdfPathOps(0, Number.POSITIVE_INFINITY, 100, 50, r)).toEqual([]);
    expect(buildRoundedRectPdfPathOps(0, 0, 0, 50, r)).toEqual([]);
    expect(buildRoundedRectPdfPathOps(0, 0, 100, -1, r)).toEqual([]);
  });

  it('sanitizes NaN/negative radii and proportionally scales oversized corner radii', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 200]);
    const ops = buildRoundedRectPdfPathOps(0, 0, 100, 50, {
      tl: 80,
      tr: 80,
      br: -10,
      bl: Number.NaN,
    });
    page.pushOperators(...ops);
    const text = readPageOps(page).join('\n');
    expect(text).not.toContain('NaN');
    expect(text).not.toContain('Infinity');
    // tl+tr = 160 > 100 -> scaleFactor = 100/160 = 0.625 => tl=50, tr=50 (also <= height 50)
    // moveTo(50, 50) -> lineTo(50, 50)
    expect(text).toContain('50 50 m');
    expect(text).toContain('50 50 l');
  });
});
