import { describe, it, expect } from 'vitest';
import { PDFArray, PDFContentStream, PDFDocument, type PDFPage } from 'pdf-lib';
import { drawColumnRules } from './draw-column-rules.js';
import type { CMYKColor } from './draw-border.js';
import { MM_TO_PT } from './pdf-units.js';

const BLACK: CMYKColor = { c: 0, m: 0, y: 0, k: 255 };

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

const opNames = (page: PDFPage): string[] =>
  readPageOps(page).map((op) => op.split(' ').pop() ?? '');

const makePage = async (): Promise<PDFPage> => {
  const doc = await PDFDocument.create();
  return doc.addPage([200, 200]);
};

const verticalRule = (overrides: Record<string, unknown> = {}) => ({
  x: 10,
  y1: 20,
  y2: 60,
  width: 1,
  color: BLACK,
  style: 'solid' as const,
  ...overrides,
});

describe('drawColumnRules — operator emission', () => {
  it('vertical solid rule emits move/line/width/stroke', async () => {
    const page = await makePage();
    drawColumnRules(page, { rules: [verticalRule()] });
    const names = opNames(page);
    expect(names).toContain('m');
    expect(names).toContain('l');
    expect(names).toContain('w');
    expect(names).toContain('S');
  });

  it('horizontal rule (x2 > x) draws a horizontal line', async () => {
    const page = await makePage();
    drawColumnRules(page, {
      rules: [{ x: 10, x2: 50, y1: 30, y2: 30, width: 1, color: BLACK, style: 'solid' }],
    });
    const line = readPageOps(page).find((op) => op.endsWith(' l'));
    expect(line).toBeDefined();
    // end x = x2, end y unchanged (horizontal)
    const [endX, endY] = line!.split(' ').map(Number);
    expect(endX).toBeCloseTo(50 * MM_TO_PT, 6);
    expect(endY).toBeCloseTo(200 - 30 * MM_TO_PT, 6);
  });

  it('dashed and dotted rules emit a dash operator', async () => {
    for (const style of ['dashed', 'dotted'] as const) {
      const page = await makePage();
      drawColumnRules(page, { rules: [verticalRule({ style })] });
      expect(opNames(page)).toContain('d');
    }
  });

  it('skips rules with non-positive width', async () => {
    const page = await makePage();
    drawColumnRules(page, { rules: [verticalRule({ width: 0 })] });
    expect(opNames(page)).not.toContain('S');
  });

  it('skips degenerate vertical rules (y2 <= y1)', async () => {
    const page = await makePage();
    drawColumnRules(page, { rules: [verticalRule({ y2: 20 })] });
    expect(opNames(page)).not.toContain('S');
  });

  it('rotation wraps each rule in q/cm/Q', async () => {
    const page = await makePage();
    drawColumnRules(page, { rules: [verticalRule()], rotation: 20 });
    const names = opNames(page);
    expect(names).toContain('q');
    expect(names).toContain('cm');
    expect(names).toContain('Q');
    expect(names).toContain('S');
  });

  it('no-op for an empty rule list', async () => {
    const page = await makePage();
    drawColumnRules(page, { rules: [] });
    expect(opNames(page)).toEqual([]);
  });
});
