import type { PageGuide } from 'layout-element';

/** 눈금자 트랙 두께 (px). */
export const RULER_THICKNESS_PX = 20;

/** 표시 정밀도(0.01)로 반올림한다 — 부동소수 오차와 `-0`을 정규화한다. */
export const roundMm = (value: number): number => {
  const rounded = Math.round(value * 100) / 100;
  return rounded === 0 ? 0 : rounded;
};

/** 메이저 눈금 라벨 간 최소 화면 간격 (px). */
export const MIN_MAJOR_LABEL_PX = 40;

/** 눈금자 축. */
export type RulerAxis = 'x' | 'y';

/** 눈금 간격 단계 (mm). */
export type RulerStepConfig = {
  majorMm: number;
  mediumMm: number;
  minorMm: number;
};

/** 눈금자 세그먼트 계산용 페이지 입력. */
export type RulerPageInput = {
  pageId: string;
  rect: { left: number; top: number; width: number; height: number };
  widthMm: number;
  heightMm: number;
  ppm: number;
  bleedLeft?: number;
  bleedRight?: number;
  bleedTop?: number;
  bleedBottom?: number;
  guides?: ReadonlyArray<PageGuide>;
};

/** 눈금자 세그먼트 내 가이드선 + 출처 페이지 매핑 엔트리. */
export type RulerGuideEntry = {
  pageId: string;
  guide: PageGuide;
};

/** 눈금자 트랙 내 단일 활성 페이지 세그먼트. */
export type RulerSegment = {
  pageId: string;
  /** 면의 trim 0mm 원점의 눈금자 내 화면 좌표 (px) */
  originPx: number;
  /** 실제 렌더 배율 (px per mm = page.ppm * previewScale) */
  pxPerMm: number;
  /** 뷰포트 클리핑된 시작 mm (trim 0 기준, 도련 영역은 음수 가능) */
  startMm: number;
  /** 뷰포트 클리핑된 끝 mm */
  endMm: number;
  /** 뷰포트 클리핑된 시작 px */
  clipStartPx: number;
  /** 뷰포트 클리핑된 끝 px */
  clipEndPx: number;
  /** 면 trim 전체 길이 (mm) */
  trimLengthMm: number;
  /** 이 축에 해당하는 사용자 가이드선 목록 */
  guides: ReadonlyArray<PageGuide>;
  /** 가이드선별 출처 페이지 매핑 (병합 세그먼트에서 개별 마커 소속 페이지 보존용) */
  guideEntries?: ReadonlyArray<RulerGuideEntry>;
};

/**
 * 현재 화면 배율(`pxPerMm`)에 맞는 눈금 간격 단계를 선택한다.
 */
export const selectRulerStepMm = (pxPerMm: number): RulerStepConfig => {
  if (pxPerMm >= 18) return { majorMm: 5, mediumMm: 1, minorMm: 0.5 };
  if (pxPerMm >= 8) return { majorMm: 10, mediumMm: 5, minorMm: 1 };
  if (pxPerMm >= 3.5) return { majorMm: 20, mediumMm: 10, minorMm: 2 };
  if (pxPerMm >= 1.5) return { majorMm: 50, mediumMm: 10, minorMm: 5 };
  return { majorMm: 100, mediumMm: 50, minorMm: 20 };
};

/**
 * 활성 표시 면 집합(`visiblePageIds`)을 기준으로 눈금자 세그먼트 목록을 계산한다.
 *
 * - 수평 눈금자(`axis: 'x'`): 각 면의 `0mm` trim 좌측 끝 기준 투영 및 bleed 클리핑.
 * - 수직 눈금자(`axis: 'y'`): 동일 Y행(`|originA - originB| < 1 && |lenA - lenB| < 0.1`)에
 *   놓인 좌/우 면은 1개의 세그먼트로 병합해 눈금 숫자 겹침을 방지한다.
 */
export const computeRulerSegments = (params: {
  axis: RulerAxis;
  visiblePageIds: ReadonlyArray<string>;
  pages: ReadonlyArray<RulerPageInput>;
  rulerRect: { left: number; top: number; width: number; height: number };
  previewScale: number;
}): RulerSegment[] => {
  const { axis, visiblePageIds, pages, rulerRect, previewScale } = params;
  if (visiblePageIds.length === 0 || previewScale <= 0) return [];

  const visibleSet = new Set(visiblePageIds);
  const trackLength = axis === 'x' ? rulerRect.width : rulerRect.height;
  if (trackLength <= 0) return [];

  const rawSegments: RulerSegment[] = [];

  for (const page of pages) {
    if (!visibleSet.has(page.pageId)) continue;
    const pxPerMm = page.ppm * previewScale;
    if (!Number.isFinite(pxPerMm) || pxPerMm <= 0) continue;

    const originPx = axis === 'x'
      ? page.rect.left - rulerRect.left
      : page.rect.top - rulerRect.top;
    const trimLengthMm = axis === 'x' ? page.widthMm : page.heightMm;
    const bleedStart = axis === 'x' ? (page.bleedLeft ?? 0) : (page.bleedTop ?? 0);
    const bleedEnd = axis === 'x' ? (page.bleedRight ?? 0) : (page.bleedBottom ?? 0);

    const rawStartPx = originPx - bleedStart * pxPerMm;
    const rawEndPx = originPx + (trimLengthMm + bleedEnd) * pxPerMm;

    const clipStartPx = Math.max(0, rawStartPx);
    const clipEndPx = Math.min(trackLength, rawEndPx);
    if (clipEndPx <= clipStartPx) continue;

    const startMm = (clipStartPx - originPx) / pxPerMm;
    const endMm = (clipEndPx - originPx) / pxPerMm;
    const axisGuides = (page.guides ?? []).filter((g) => g.axis === axis);
    const guideEntries: RulerGuideEntry[] = axisGuides.map((guide) => ({
      pageId: page.pageId,
      guide,
    }));

    rawSegments.push({
      pageId: page.pageId,
      originPx,
      pxPerMm,
      startMm,
      endMm,
      clipStartPx,
      clipEndPx,
      trimLengthMm,
      guides: axisGuides,
      guideEntries,
    });
  }

  if (axis === 'x' || rawSegments.length <= 1) {
    return rawSegments;
  }

  // 수직 눈금자: 동일 Y행(좌/우 펼침면) 세그먼트 병합 (개별 마커의 출처 pageId 보존)
  const merged: RulerSegment[] = [];
  for (const seg of rawSegments) {
    const existing = merged.find(
      (m) =>
        Math.abs(m.originPx - seg.originPx) < 1
        && Math.abs(m.trimLengthMm - seg.trimLengthMm) < 0.1,
    );
    if (existing) {
      const existingEntries = existing.guideEntries
        ?? existing.guides.map((guide) => ({ pageId: existing.pageId, guide }));
      const nextEntries = seg.guideEntries
        ?? seg.guides.map((guide) => ({ pageId: seg.pageId, guide }));
      const seenKeys = new Set(existingEntries.map((e) => `${e.pageId}\0${e.guide.id}`));
      const combinedEntries = [...existingEntries];
      for (const entry of nextEntries) {
        const key = `${entry.pageId}\0${entry.guide.id}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          combinedEntries.push(entry);
        }
      }
      existing.guideEntries = combinedEntries;
      existing.guides = combinedEntries.map((e) => e.guide);
      continue;
    }
    merged.push({ ...seg });
  }

  return merged;
};

/**
 * 주어진 눈금자 세그먼트 목록에서 특정 트랙 픽셀 위치에 해당하는 세그먼트를 찾는다.
 */
export const findSegmentAtPx = (
  segments: ReadonlyArray<RulerSegment>,
  trackPx: number,
): RulerSegment | null => {
  for (const seg of segments) {
    if (trackPx >= seg.clipStartPx && trackPx <= seg.clipEndPx) {
      return seg;
    }
  }
  return null;
};
