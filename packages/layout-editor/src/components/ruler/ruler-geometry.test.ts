import { describe, expect, it } from 'vitest';
import {
  computeRulerSegments,
  selectRulerStepMm,
  type RulerPageInput,
} from './ruler-geometry';

const makePage = (overrides: Partial<RulerPageInput> & { pageId: string }): RulerPageInput => ({
  rect: { left: 100, top: 50, width: 200, height: 300 },
  widthMm: 100,
  heightMm: 150,
  ppm: 2,
  ...overrides,
});

describe('selectRulerStepMm', () => {
  it('adapts major/medium/minor tick steps to pxPerMm', () => {
    expect(selectRulerStepMm(20)).toEqual({ majorMm: 5, mediumMm: 1, minorMm: 0.5 });
    expect(selectRulerStepMm(10)).toEqual({ majorMm: 10, mediumMm: 5, minorMm: 1 });
    expect(selectRulerStepMm(4)).toEqual({ majorMm: 20, mediumMm: 10, minorMm: 2 });
    expect(selectRulerStepMm(2)).toEqual({ majorMm: 50, mediumMm: 10, minorMm: 5 });
    expect(selectRulerStepMm(0.5)).toEqual({ majorMm: 100, mediumMm: 50, minorMm: 20 });
  });
});

describe('computeRulerSegments', () => {
  it('renders only the focused page during normal editing', () => {
    const pages: RulerPageInput[] = [
      makePage({ pageId: 'p1', rect: { left: 100, top: 50, width: 200, height: 300 } }),
      makePage({ pageId: 'p2', rect: { left: 300, top: 50, width: 200, height: 300 } }),
    ];

    const segs = computeRulerSegments({
      axis: 'x',
      visiblePageIds: ['p2'],
      pages,
      rulerRect: { left: 50, top: 0, width: 600, height: 20 },
      previewScale: 1,
    });

    expect(segs).toHaveLength(1);
    expect(segs[0]!.pageId).toBe('p2');
    expect(segs[0]!.originPx).toBe(250);
    expect(segs[0]!.pxPerMm).toBe(2);
    expect(segs[0]!.clipStartPx).toBe(250);
    expect(segs[0]!.clipEndPx).toBe(450);
  });

  it('shows multiple pages simultaneously on horizontal ruler and merges identical-Y spread pages on vertical ruler', () => {
    const pages: RulerPageInput[] = [
      makePage({
        pageId: 'p1',
        rect: { left: 100, top: 50, width: 200, height: 300 },
        guides: [{ id: 'g1', axis: 'y', offsetMm: 20 }],
      }),
      makePage({
        pageId: 'p2',
        rect: { left: 300, top: 50, width: 200, height: 300 },
        guides: [{ id: 'g2', axis: 'y', offsetMm: 40 }],
      }),
    ];

    const xSegs = computeRulerSegments({
      axis: 'x',
      visiblePageIds: ['p1', 'p2'],
      pages,
      rulerRect: { left: 50, top: 0, width: 600, height: 20 },
      previewScale: 1,
    });
    expect(xSegs).toHaveLength(2);
    expect(xSegs[0]!.pageId).toBe('p1');
    expect(xSegs[1]!.pageId).toBe('p2');

    const ySegs = computeRulerSegments({
      axis: 'y',
      visiblePageIds: ['p1', 'p2'],
      pages,
      rulerRect: { left: 0, top: 20, width: 20, height: 500 },
      previewScale: 1,
    });
    // 동일 Y행 좌우 면은 1개의 세그먼트로 병합되며 가이드선 마커와 출처 pageId 매핑이 보존된다
    expect(ySegs).toHaveLength(1);
    expect(ySegs[0]!.originPx).toBe(30);
    expect(ySegs[0]!.guides.map((g) => g.id)).toEqual(['g1', 'g2']);
    expect(ySegs[0]!.guideEntries).toEqual([
      { pageId: 'p1', guide: { id: 'g1', axis: 'y', offsetMm: 20 } },
      { pageId: 'p2', guide: { id: 'g2', axis: 'y', offsetMm: 40 } },
    ]);

    // 서로 다른 면에 동일 guide id('g-dup')가 있어도 각각 출처 pageId별로 보존되어야 한다
    const dupPages: RulerPageInput[] = [
      makePage({
        pageId: 'p1',
        rect: { left: 100, top: 50, width: 200, height: 300 },
        guides: [{ id: 'g-dup', axis: 'y', offsetMm: 20 }],
      }),
      makePage({
        pageId: 'p2',
        rect: { left: 300, top: 50, width: 200, height: 300 },
        guides: [{ id: 'g-dup', axis: 'y', offsetMm: 45 }],
      }),
    ];
    const dupYSegs = computeRulerSegments({
      axis: 'y',
      visiblePageIds: ['p1', 'p2'],
      pages: dupPages,
      rulerRect: { left: 0, top: 20, width: 20, height: 500 },
      previewScale: 1,
    });
    expect(dupYSegs[0]!.guideEntries).toEqual([
      { pageId: 'p1', guide: { id: 'g-dup', axis: 'y', offsetMm: 20 } },
      { pageId: 'p2', guide: { id: 'g-dup', axis: 'y', offsetMm: 45 } },
    ]);
  });

  it('scales pxPerMm and extends range for bleed', () => {
    const pages: RulerPageInput[] = [
      makePage({
        pageId: 'p1',
        rect: { left: 100, top: 50, width: 400, height: 600 },
        ppm: 2,
        bleedLeft: 3,
        bleedRight: 3,
      }),
    ];

    const segs = computeRulerSegments({
      axis: 'x',
      visiblePageIds: ['p1'],
      pages,
      rulerRect: { left: 50, top: 0, width: 800, height: 20 },
      previewScale: 2,
    });

    expect(segs).toHaveLength(1);
    expect(segs[0]!.pxPerMm).toBe(4);
    expect(segs[0]!.originPx).toBe(50);
    expect(segs[0]!.clipStartPx).toBe(50 - 3 * 4);
    expect(segs[0]!.clipEndPx).toBe(50 + 103 * 4);
  });
});
