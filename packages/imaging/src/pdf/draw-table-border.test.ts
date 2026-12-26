import { describe, it, expect } from 'vitest';
import { PDFArray, PDFContentStream, PDFDocument, type PDFPage } from 'pdf-lib';
import { drawTableBorderEdges } from './draw-table-border.js';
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

const horizontalEdge = (overrides: Record<string, unknown> = {}) => ({
  direction: 'horizontal' as const,
  x: 10,
  y: 20,
  length: 30,
  width: 1,
  color: BLACK,
  style: 'solid' as const,
  lineIndex: 1,
  ...overrides,
});

describe('drawTableBorderEdges — operator emission', () => {
  it('solid horizontal edge emits move/line/width/stroke with CMYK stroke colour', async () => {
    const page = await makePage();
    drawTableBorderEdges(page, {
      rowCount: 3,
      colCount: 3,
      edges: [horizontalEdge()],
    });
    const names = opNames(page);
    expect(names).toContain('m');
    expect(names).toContain('l');
    expect(names).toContain('w');
    expect(names).toContain('S');
    const text = readPageOps(page).join('\n');
    expect(text).toContain('0 0 0 1 K');
  });

  it('dashed and dotted edges emit a dash(d) operator with thickness-scaled pattern', async () => {
    for (const style of ['dashed', 'dotted'] as const) {
      const page = await makePage();
      drawTableBorderEdges(page, {
        rowCount: 3,
        colCount: 3,
        edges: [horizontalEdge({ style })],
      });
      expect(opNames(page)).toContain('d');
      const dashOp = readPageOps(page).find((op) => op.endsWith(' d'));
      expect(dashOp).toBeDefined();
    }
  });

  it('dashed pattern is [3t, 1.5t] of the mm thickness', async () => {
    const page = await makePage();
    drawTableBorderEdges(page, {
      rowCount: 3,
      colCount: 3,
      edges: [horizontalEdge({ width: 2, style: 'dashed' })],
    });
    const dashOp = readPageOps(page).find((op) => op.endsWith(' d'));
    expect(dashOp).toBeDefined();
    if (!dashOp) throw new Error('expected dash operator');
    const nums = (dashOp.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    expect(nums[0]).toBeCloseTo(2 * MM_TO_PT * 3, 6);
    expect(nums[1]).toBeCloseTo(2 * MM_TO_PT * 1.5, 6);
  });

  it('skips edges with non-positive width', async () => {
    const page = await makePage();
    drawTableBorderEdges(page, {
      rowCount: 3,
      colCount: 3,
      edges: [horizontalEdge({ width: 0 }), horizontalEdge({ width: -1 })],
    });
    expect(opNames(page)).not.toContain('S');
  });

  it('rotated edge wraps in q/cm/Q graphics-state and flips Y scale', async () => {
    const page = await makePage();
    drawTableBorderEdges(page, {
      rowCount: 3,
      colCount: 3,
      edges: [horizontalEdge()],
      rotation: 45,
    });
    const names = opNames(page);
    expect(names).toContain('q');
    expect(names).toContain('cm');
    expect(names).toContain('Q');
    expect(names).toContain('S');
    const cmLines = readPageOps(page).filter((op) => op.endsWith(' cm'));
    // translate + rotateDegrees + scale(1,-1)
    expect(cmLines.length).toBe(3);
    const scaleLine = cmLines[2];
    if (!scaleLine) throw new Error('expected third cm operator');
    const scaleNums = scaleLine.split(' ').map(Number);
    expect(scaleNums[0]).toBe(1);
    expect(scaleNums[3]).toBe(-1);
  });

  it('outer-left (lineIndex 0) vertical edge shifts centre inward by width/2', async () => {
    const page = await makePage();
    drawTableBorderEdges(page, {
      rowCount: 3,
      colCount: 3,
      edges: [
        {
          direction: 'vertical',
          x: 10,
          y: 20,
          length: 30,
          width: 2,
          color: BLACK,
          style: 'solid',
          lineIndex: 0,
        },
      ],
    });
    // vertical: start x = (x + width/2) in mm → pt
    const move = readPageOps(page).find((op) => op.endsWith(' m'));
    expect(move).toBeDefined();
    if (!move) throw new Error('expected move operator');
    const x = Number(move.trim().split(' ')[0]);
    expect(x).toBeCloseTo((10 + 1) * MM_TO_PT, 6);
  });

  it('inner edge (lineIndex between 0 and count) keeps the boundary centre', async () => {
    const page = await makePage();
    drawTableBorderEdges(page, {
      rowCount: 3,
      colCount: 3,
      edges: [horizontalEdge({ lineIndex: 1, width: 2 })],
    });
    const move = readPageOps(page).find((op) => op.endsWith(' m'));
    expect(move).toBeDefined();
    if (!move) throw new Error('expected move operator');
    const x = Number(move.trim().split(' ')[0]);
    expect(x).toBeCloseTo(10 * MM_TO_PT, 6);
  });
});
