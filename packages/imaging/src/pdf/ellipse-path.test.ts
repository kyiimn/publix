import { describe, it, expect } from 'vitest';
import { PDFDocument, PDFArray, PDFContentStream, type PDFPage } from 'pdf-lib';
import { buildEllipsePdfPathOps } from './ellipse-path.js';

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

describe('buildEllipsePdfPathOps', () => {
  it('직선 구간 없이 moveTo + Cubic Bézier×4 + closePath(h)를 생성한다', async () => {
    const page = await makePage();
    page.pushOperators(...buildEllipsePdfPathOps(0, 0, 100, 50));
    expect(opNames(page)).toEqual(['m', 'c', 'c', 'c', 'c', 'h']);
  });

  it('제어점 공식: 첫 c는 (cx−rx, cy+k·ry)/(cx−k·rx, cy+ry) → (cx, cy+ry)', async () => {
    const page = await makePage();
    page.pushOperators(...buildEllipsePdfPathOps(0, 0, 100, 50));
    const ops = readPageOps(page);
    // ops[0] = "0 25 m", ops[1] = "0 38.807... 22.385... 50 50 50 c"
    const firstC = ops[1]!.split(' ').map(Number);
    expect(firstC[0]).toBeCloseTo(0, 6);
    expect(firstC[1]).toBeCloseTo(38.8071, 3);
    expect(firstC[2]).toBeCloseTo(22.3857, 3);
    expect(firstC[3]).toBeCloseTo(50, 6);
    expect(firstC[4]).toBeCloseTo(50, 6);
    expect(firstC[5]).toBeCloseTo(50, 6);
  });

  it('시작점은 좌단 극점 (cx−rx, cy)이다', async () => {
    const page = await makePage();
    page.pushOperators(...buildEllipsePdfPathOps(0, 0, 100, 50));
    const first = readPageOps(page)[0]!.split(' ').map(Number);
    expect(first[0]).toBeCloseTo(0, 6);
    expect(first[1]).toBeCloseTo(25, 6);
  });

  it('축이 0 이하면 빈 배열을 반환한다', () => {
    expect(buildEllipsePdfPathOps(0, 0, 0, 50)).toEqual([]);
    expect(buildEllipsePdfPathOps(0, 0, 100, 0)).toEqual([]);
  });

  it('비유한 좌표/치수 입력 시 빈 배열을 반환한다 (P42 / PDF-B2)', () => {
    expect(buildEllipsePdfPathOps(Number.NaN, 0, 100, 50)).toEqual([]);
    expect(buildEllipsePdfPathOps(0, Number.POSITIVE_INFINITY, 100, 50)).toEqual([]);
    expect(buildEllipsePdfPathOps(0, 0, Number.NaN, 50)).toEqual([]);
    expect(buildEllipsePdfPathOps(0, 0, 100, Number.POSITIVE_INFINITY)).toEqual([]);
  });
});
