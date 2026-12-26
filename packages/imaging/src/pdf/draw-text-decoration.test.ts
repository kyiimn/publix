import { describe, it, expect } from 'vitest';
import { PDFArray, PDFContentStream, PDFDocument, type PDFPage } from 'pdf-lib';
import { drawTextDecorations } from './draw-text-decoration.js';
import type { CMYKColor } from './draw-border.js';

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

const deco = (overrides: Record<string, unknown> = {}) => ({
  kind: 'underline' as const,
  x: 10,
  y: 20,
  width: 30,
  height: 0.2,
  color: BLACK,
  ...overrides,
});

describe('drawTextDecorations — operator emission', () => {
  it('draws a filled rectangle per decoration with CMYK fill', async () => {
    const page = await makePage();
    drawTextDecorations(page, { decorations: [deco(), deco({ kind: 'breakline' })] });
    const names = opNames(page);
    expect(names).toContain('h');
    expect(names.filter((n) => n === 'f').length).toBe(2);
    const text = readPageOps(page).join('\n');
    expect(text).toContain('0 0 0 1 k');
  });

  it('skips decorations with non-positive height or width', async () => {
    const page = await makePage();
    drawTextDecorations(page, {
      decorations: [deco({ height: 0 }), deco({ width: 0 }), deco({ height: -1 })],
    });
    expect(opNames(page)).not.toContain('f');
  });

  it('no-op for an empty decoration list', async () => {
    const page = await makePage();
    drawTextDecorations(page, { decorations: [] });
    expect(opNames(page)).toEqual([]);
  });

  it('rotation wraps rectangles in q/cm/Q graphics state', async () => {
    const page = await makePage();
    drawTextDecorations(page, { decorations: [deco()], rotation: 30 });
    const names = opNames(page);
    expect(names).toContain('q');
    expect(names).toContain('cm');
    expect(names).toContain('Q');
    expect(names).toContain('f');
  });

  it('positions the rectangle bottom at pdfHeight - (y + height)', async () => {
    const page = await makePage();
    drawTextDecorations(page, { decorations: [deco({ y: 20, height: 2 })] });
    const translateOp = readPageOps(page).find((op) => op.endsWith(' cm'));
    expect(translateOp).toBeDefined();
    const parts = translateOp!.split(' ').map(Number);
    expect(parts[4]).toBeCloseTo(10 * (72 / 25.4), 6);
    expect(parts[5]).toBeCloseTo(200 - (20 + 2) * (72 / 25.4), 6);
  });
});
