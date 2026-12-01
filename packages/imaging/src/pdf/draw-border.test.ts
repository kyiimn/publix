import { describe, it, expect } from 'vitest';
import { PDFDocument, PDFArray, PDFContentStream, type PDFPage } from 'pdf-lib';
import { drawBorder } from './draw-border.js';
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

const moveToYs = (page: PDFPage): number[] =>
  readPageOps(page)
    .filter((op) => op.split(' ').pop() === 'm')
    .map((op) => Number(op.split(' ')[1]));

const makePage = async (): Promise<PDFPage> => {
  const doc = await PDFDocument.create();
  return doc.addPage([200, 200]);
};

describe('drawBorder — 둥근 모서리', () => {
  it('균일 두께 + borderRadius는 stroke(S) + Cubic Bézier(c)를 생성한다', async () => {
    const page = await makePage();
    drawBorder(page, {
      color: BLACK,
      rect: { x: 10, y: 10, width: 50, height: 30 },
      style: 'solid',
      width: { top: 1, bottom: 1, left: 1, right: 1 },
      borderRadius: { tl: 5, tr: 5, br: 5, bl: 5 },
    });
    const names = opNames(page);
    expect(names).toContain('S');
    expect(names).toContain('c');
  });

  it('비균일 두께 + borderRadius는 even-odd fill(f*) + 외곽/내측 2개 서브패스(8개 c)를 생성한다', async () => {
    const page = await makePage();
    drawBorder(page, {
      color: BLACK,
      rect: { x: 10, y: 10, width: 50, height: 30 },
      style: 'solid',
      width: { top: 1, bottom: 2, left: 3, right: 4 },
      borderRadius: { tl: 5, tr: 5, br: 5, bl: 5 },
    });
    const names = opNames(page);
    expect(names).toContain('f*');
    expect(names.filter((n) => n === 'c').length).toBe(8);
  });

  it('비균일 두께 비회전: 내측 사각형 moveTo Y가 외곽보다 아래(안쪽)에 위치한다', async () => {
    const page = await makePage();
    drawBorder(page, {
      color: BLACK,
      rect: { x: 10, y: 10, width: 50, height: 30 },
      style: 'solid',
      width: { top: 1, bottom: 2, left: 3, right: 4 },
      borderRadius: { tl: 5, tr: 5, br: 5, bl: 5 },
    });
    const ys = moveToYs(page);
    expect(ys.length).toBe(2);
    const outerY = ys[0];
    const innerY = ys[1];
    expect(outerY).not.toBeUndefined();
    expect(innerY).not.toBeUndefined();
    if (outerY !== undefined && innerY !== undefined) {
      expect(innerY).toBeLessThan(outerY);
    }
  });

  it('borderRadius가 없으면 c/f* 없이 직선 stroke만 생성한다', async () => {
    const page = await makePage();
    drawBorder(page, {
      color: BLACK,
      rect: { x: 10, y: 10, width: 50, height: 30 },
      style: 'solid',
      width: { top: 1, bottom: 1, left: 1, right: 1 },
    });
    const names = opNames(page);
    expect(names).toContain('S');
    expect(names).not.toContain('c');
    expect(names).not.toContain('f*');
  });

  it('회전 + 균일 두께 + borderRadius는 q/cm/S/c/Q를 생성한다', async () => {
    const page = await makePage();
    drawBorder(page, {
      color: BLACK,
      rect: { x: 10, y: 10, width: 50, height: 30 },
      style: 'solid',
      width: { top: 1, bottom: 1, left: 1, right: 1 },
      rotation: 45,
      borderRadius: { tl: 5, tr: 5, br: 5, bl: 5 },
    });
    const names = opNames(page);
    expect(names).toContain('q');
    expect(names).toContain('cm');
    expect(names).toContain('S');
    expect(names).toContain('c');
    expect(names).toContain('Q');
  });

  it('회전 + 비균일 두께 + borderRadius는 q/cm/f*/c/Q를 생성한다', async () => {
    const page = await makePage();
    drawBorder(page, {
      color: BLACK,
      rect: { x: 10, y: 10, width: 50, height: 30 },
      style: 'solid',
      width: { top: 1, bottom: 2, left: 3, right: 4 },
      rotation: 45,
      borderRadius: { tl: 5, tr: 5, br: 5, bl: 5 },
    });
    const names = opNames(page);
    expect(names).toContain('q');
    expect(names).toContain('cm');
    expect(names).toContain('f*');
    expect(names).toContain('c');
    expect(names).toContain('Q');
  });

  it('dashed + borderRadius는 dash(d) + stroke(S) + c를 생성한다', async () => {
    const page = await makePage();
    drawBorder(page, {
      color: BLACK,
      rect: { x: 10, y: 10, width: 50, height: 30 },
      style: 'dashed',
      width: { top: 1, bottom: 1, left: 1, right: 1 },
      borderRadius: { tl: 5, tr: 5, br: 5, bl: 5 },
    });
    const names = opNames(page);
    expect(names).toContain('d');
    expect(names).toContain('S');
    expect(names).toContain('c');
  });

  it('dotted + borderRadius는 dash(d) + stroke(S) + c를 생성한다', async () => {
    const page = await makePage();
    drawBorder(page, {
      color: BLACK,
      rect: { x: 10, y: 10, width: 50, height: 30 },
      style: 'dotted',
      width: { top: 1, bottom: 1, left: 1, right: 1 },
      borderRadius: { tl: 5, tr: 5, br: 5, bl: 5 },
    });
    const names = opNames(page);
    expect(names).toContain('d');
    expect(names).toContain('S');
    expect(names).toContain('c');
  });

  it('비균일 두께 + dashed + borderRadius는 링 클리핑(W*)과 변별 dash(d)+stroke(S)를 생성한다', async () => {
    const page = await makePage();
    drawBorder(page, {
      color: BLACK,
      rect: { x: 10, y: 10, width: 50, height: 30 },
      style: 'dashed',
      width: { top: 2, bottom: 0, left: 1, right: 0 },
      borderRadius: { tl: 5, tr: 5, br: 5, bl: 5 },
    });
    const names = opNames(page);
    expect(names).toContain('W*');
    expect(names).toContain('d');
    expect(names.filter((n) => n === 'S').length).toBe(2);
    expect(names).not.toContain('f*');
  });
});

describe('drawBorder — 타원 (균일 두께 단일 스트로크)', () => {
  it('shape ellipse는 4면 두께 최댓값으로 균일 stroke(S) + Cubic Bézier(c)×4를 생성한다', async () => {
    const page = await makePage();
    drawBorder(page, {
      color: BLACK,
      rect: { x: 10, y: 10, width: 50, height: 30 },
      style: 'solid',
      width: { top: 1, bottom: 2, left: 3, right: 1 },
      shape: 'ellipse',
    });
    const names = opNames(page);
    expect(names).toContain('S');
    expect(names.filter((n) => n === 'c').length).toBe(4);
    expect(names).not.toContain('l');
    expect(names).not.toContain('f*');
  });

  it('4면 두께가 전부 0이면 타원 테두리를 그리지 않는다', async () => {
    const page = await makePage();
    drawBorder(page, {
      color: BLACK,
      rect: { x: 10, y: 10, width: 50, height: 30 },
      style: 'solid',
      width: { top: 0, bottom: 0, left: 0, right: 0 },
      shape: 'ellipse',
    });
    const names = opNames(page);
    expect(names).not.toContain('S');
    expect(names).not.toContain('c');
  });

  it('dashed + ellipse는 dash(d) + stroke(S) + c를 생성한다', async () => {
    const page = await makePage();
    drawBorder(page, {
      color: BLACK,
      rect: { x: 10, y: 10, width: 50, height: 30 },
      style: 'dashed',
      width: { top: 1, bottom: 1, left: 1, right: 1 },
      shape: 'ellipse',
    });
    const names = opNames(page);
    expect(names).toContain('d');
    expect(names).toContain('S');
    expect(names).toContain('c');
  });

  it('회전 + ellipse는 q/cm/S/c/Q를 생성한다', async () => {
    const page = await makePage();
    drawBorder(page, {
      color: BLACK,
      rect: { x: 10, y: 10, width: 50, height: 30 },
      style: 'solid',
      width: { top: 1, bottom: 1, left: 1, right: 1 },
      rotation: 45,
      shape: 'ellipse',
    });
    const names = opNames(page);
    expect(names).toContain('q');
    expect(names).toContain('cm');
    expect(names).toContain('S');
    expect(names).toContain('c');
    expect(names).toContain('Q');
  });

  it('setLineWidth(w)는 4면 두께 최댓값으로 균일화한다', async () => {
    const page = await makePage();
    drawBorder(page, {
      color: BLACK,
      rect: { x: 10, y: 10, width: 50, height: 30 },
      style: 'solid',
      width: { top: 1, bottom: 2, left: 3, right: 1 },
      shape: 'ellipse',
    });
    const lineWidthOp = readPageOps(page).find((op) => op.endsWith(' w'));
    expect(lineWidthOp).toBeDefined();
    expect(Number(lineWidthOp!.trim().split(' ')[0])).toBeCloseTo(3 * MM_TO_PT, 6);
  });

  it('dashed + ellipse의 dash 계수는 [3t, 1.5t]다', async () => {
    const page = await makePage();
    drawBorder(page, {
      color: BLACK,
      rect: { x: 10, y: 10, width: 50, height: 30 },
      style: 'dashed',
      width: { top: 2, bottom: 2, left: 2, right: 2 },
      shape: 'ellipse',
    });
    const dashOp = readPageOps(page).find((op) => op.endsWith(' d'));
    expect(dashOp).toBeDefined();
    const nums = (dashOp!.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    // t = 2mm → [3t, 1.5t] = [6mm, 3mm] (pt 환산), 마지막은 dash phase(0)
    expect(nums[0]).toBeCloseTo(6 * MM_TO_PT, 6);
    expect(nums[1]).toBeCloseTo(3 * MM_TO_PT, 6);
  });
});
