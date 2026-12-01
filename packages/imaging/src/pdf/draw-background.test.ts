import { describe, it, expect } from 'vitest';
import { PDFDocument, PDFArray, PDFContentStream, type PDFPage } from 'pdf-lib';
import { drawBackground } from './draw-background.js';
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

describe('drawBackground — 둥근 모서리', () => {
  it('borderRadius가 있으면 Cubic Bézier(c)와 fill(f)를 생성한다', async () => {
    const page = await makePage();
    drawBackground(page, {
      color: BLACK,
      rect: { x: 10, y: 10, width: 50, height: 30 },
      borderRadius: { tl: 5, tr: 5, br: 5, bl: 5 },
    });
    const names = opNames(page);
    expect(names).toContain('c');
    expect(names).toContain('f');
  });

  it('borderRadius가 없으면 fill 경로를 유지하고 c를 만들지 않는다', async () => {
    const page = await makePage();
    drawBackground(page, {
      color: BLACK,
      rect: { x: 10, y: 10, width: 50, height: 30 },
    });
    const names = opNames(page);
    expect(names).toContain('f');
    expect(names).not.toContain('c');
  });

  it('회전 + borderRadius는 q/cm/c/f/Q 그래픽스테이트 시퀀스를 생성한다', async () => {
    const page = await makePage();
    drawBackground(page, {
      color: BLACK,
      rect: { x: 10, y: 10, width: 50, height: 30 },
      rotation: 45,
      borderRadius: { tl: 5, tr: 5, br: 5, bl: 5 },
    });
    const names = opNames(page);
    expect(names).toContain('q');
    expect(names).toContain('cm');
    expect(names).toContain('c');
    expect(names).toContain('f');
    expect(names).toContain('Q');
  });

  it('shape ellipse는 Cubic Bézier(c)×4와 fill(f)를 생성하고 직선(l)을 만들지 않는다', async () => {
    const page = await makePage();
    drawBackground(page, {
      color: BLACK,
      rect: { x: 10, y: 10, width: 50, height: 30 },
      shape: 'ellipse',
    });
    const names = opNames(page);
    expect(names).toContain('f');
    expect(names.filter((n) => n === 'c').length).toBe(4);
    expect(names).not.toContain('l');
  });
});
