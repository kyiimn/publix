import { describe, it, expect } from 'vitest';
import { PDFArray, PDFContentStream, PDFDocument, type PDFPage } from 'pdf-lib';
import { drawDiagonals } from './draw-diagonal.js';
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

const diagonal = (overrides: Record<string, unknown> = {}) => ({
  direction: 'tl-br' as const,
  x1: 10,
  y1: 20,
  x2: 90,
  y2: 80,
  width: 1,
  color: BLACK,
  ...overrides,
});

describe('drawDiagonals — operator emission', () => {
  it('draws move/line/stroke for each diagonal', async () => {
    const page = await makePage();
    drawDiagonals(page, { diagonals: [diagonal(), diagonal({ direction: 'tr-bl' })] });
    const names = opNames(page);
    expect(names.filter((n) => n === 'S').length).toBe(2);
    expect(names.filter((n) => n === 'l').length).toBe(2);
    expect(names).toContain('w');
  });

  it('maps mm endpoints to PDF points with Y flip', async () => {
    const page = await makePage();
    drawDiagonals(page, { diagonals: [diagonal()] });
    const move = readPageOps(page).find((op) => op.endsWith(' m'));
    const line = readPageOps(page).find((op) => op.endsWith(' l'));
    expect(move).toBeDefined();
    expect(line).toBeDefined();
    const [mx, my] = move!.split(' ').map(Number);
    const [lx, ly] = line!.split(' ').map(Number);
    expect(mx).toBeCloseTo(10 * MM_TO_PT, 6);
    expect(my).toBeCloseTo(200 - 20 * MM_TO_PT, 6);
    expect(lx).toBeCloseTo(90 * MM_TO_PT, 6);
    expect(ly).toBeCloseTo(200 - 80 * MM_TO_PT, 6);
  });

  it('skips diagonals with non-positive width', async () => {
    const page = await makePage();
    drawDiagonals(page, { diagonals: [diagonal({ width: 0 }), diagonal({ width: -1 })] });
    expect(opNames(page)).not.toContain('S');
  });

  it('no-op for an empty diagonal list', async () => {
    const page = await makePage();
    drawDiagonals(page, { diagonals: [] });
    expect(opNames(page)).toEqual([]);
  });

  it('emits a rotation transform for rotated diagonals and stays byte-identical for 0/undefined', async () => {
    const rotatedPage = await makePage();
    drawDiagonals(rotatedPage, { diagonals: [diagonal()], rotation: 45 });
    const rotatedNames = opNames(rotatedPage);
    expect(rotatedNames).toContain('cm');
    expect(rotatedNames.filter((n) => n === 'cm').length).toBeGreaterThanOrEqual(3);
    expect(rotatedNames).toContain('S');

    const undefinedPage = await makePage();
    const zeroPage = await makePage();
    drawDiagonals(undefinedPage, { diagonals: [diagonal()] });
    drawDiagonals(zeroPage, { diagonals: [diagonal()], rotation: 0 });
    expect(readPageOps(zeroPage)).toEqual(readPageOps(undefinedPage));

    const rotatedLocalMoves = readPageOps(rotatedPage).filter((op) => op.endsWith(' m'));
    expect(rotatedLocalMoves[0]).toBe('0 0 m');
    const rotatedLineOps = readPageOps(rotatedPage).filter((op) => op.endsWith(' l'));
    const move = rotatedLineOps[0]?.split(' ') ?? [];
    expect(Number(move[0])).toBeCloseTo((90 - 10) * MM_TO_PT, 3);
    expect(Number(move[1])).toBeCloseTo((80 - 20) * MM_TO_PT, 3);
  });
});
