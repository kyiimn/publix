import {
  resolveThreadConnectorChain,
  type EditManager,
  type LayoutFrameElement,
} from 'layout-element/react';

/** 눈금자 트랙 내 프레임 시작·끝점 (눈금자 로컬 화면 px). */
export type RulerExtent = {
  startPx: number;
  endPx: number;
};

/** 두 축의 프레임 시작·끝점 목록. */
export type RulerFrameExtents = {
  x: ReadonlyArray<RulerExtent>;
  y: ReadonlyArray<RulerExtent>;
};

/** 표시할 프레임이 없는 상태 (참조 고정 — 불필요한 재렌더 방지). */
export const EMPTY_RULER_FRAME_EXTENTS: RulerFrameExtents = { x: [], y: [] };

/** 대상 프레임 해석에 필요한 `EditManager` 부분 계약. */
export type RulerExtentManager = Pick<
  EditManager,
  | 'textEditMode'
  | 'imageEditMode'
  | 'focusedTextFrame'
  | 'focusedNote'
  | 'noteEditSession'
  | 'focusedImage'
  | 'selectedLayouts'
  | 'getStories'
  | 'getTableStories'
>;

const closestFrame = (el: Element): LayoutFrameElement | null =>
  el.closest<LayoutFrameElement>('x-layout-frame');

/** 포커스 요소가 표 안에 있으면 표를 담은 프레임 id를 반환한다. */
const resolveTableFrameId = (focused: Element): string | null => {
  const table = focused.closest('x-layout-table');
  const frame = table !== null ? closestFrame(table) : null;
  return frame?.id || null;
};

/** 텍스트·각주·이미지 편집 중 포커스를 가진 요소를 반환한다. 편집 중이 아니면 `null`. */
const resolveFocusedElement = (manager: RulerExtentManager): Element | null => {
  if (manager.textEditMode) {
    return manager.focusedTextFrame
      ?? (manager.focusedNote !== null ? (manager.noteEditSession?.hostFrame ?? null) : null);
  }
  return manager.imageEditMode ? manager.focusedImage : null;
};

/** 텍스트·각주·이미지 편집 중 포커스를 가진 프레임을 반환한다. 없으면 `null`. */
export const resolveFocusedFrame = (manager: RulerExtentManager): LayoutFrameElement | null => {
  const focused = resolveFocusedElement(manager);
  return focused !== null ? closestFrame(focused) : null;
};

/**
 * 눈금자에 시작·끝점을 표시할 요소를 편집 모드에 따라 해석한다.
 *
 * - 텍스트 편집: 포커스된 프레임(각주 편집이면 각주 호스트). 텍스트/표 스레드에
 *   속하면 스레드의 모든 프레임. 포커스가 없으면 빈 배열.
 * - 이미지 편집: 포커스된 이미지의 프레임.
 * - 그 외(선택·레이아웃 편집 등): 선택된 모든 요소.
 *
 * 마운트되지 않은(parked) 면의 프레임은 DOM이 없으므로 제외된다.
 */
export const resolveRulerExtentTargets = (manager: RulerExtentManager): Element[] => {
  if (manager.textEditMode) {
    const focused = resolveFocusedElement(manager);
    if (focused === null) return [];

    const chain = resolveThreadConnectorChain<LayoutFrameElement>(
      {
        getSelectedThreadFrameId: () => focused.id || null,
        getStories: () => manager.getStories(),
        getSelectedTableThreadFrameId: () => resolveTableFrameId(focused),
        getTableStories: () => manager.getTableStories(),
      },
      focused.ownerDocument,
      (id) => {
        const textFrame = focused.ownerDocument.getElementById(id);
        return textFrame !== null ? closestFrame(textFrame) : null;
      },
    );
    if (chain !== null) {
      return chain.ids
        .map((id) => chain.resolveContainerFrame(id))
        .filter((frame): frame is LayoutFrameElement => frame !== null);
    }
    const frame = closestFrame(focused);
    return frame !== null ? [frame] : [];
  }

  if (manager.imageEditMode) {
    const frame = resolveFocusedFrame(manager);
    return frame !== null ? [frame] : [];
  }

  return manager.selectedLayouts;
};

type RectLike = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;

const toExtents = (
  ranges: ReadonlyArray<RulerExtent>,
  trackLength: number,
): RulerExtent[] => {
  const seen = new Set<string>();
  return ranges.filter(({ startPx, endPx }) => {
    if (endPx < 0 || startPx > trackLength) return false;
    const key = `${startPx.toFixed(1)}:${endPx.toFixed(1)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

/**
 * 요소 화면 사각형을 눈금자 로컬 좌표의 시작·끝점으로 투영한다.
 *
 * 회전 프레임은 화면 AABB의 양 끝을 쓴다. 숨김 프레임(크기 0)과 트랙 밖 구간은
 * 제외하고, 같은 위치의 구간은 하나로 합친다.
 */
export const computeRulerFrameExtents = (
  frameRects: ReadonlyArray<RectLike>,
  topRulerRect: RectLike,
  leftRulerRect: RectLike,
): RulerFrameExtents => {
  const visible = frameRects.filter((rect) => rect.width > 0 || rect.height > 0);
  if (visible.length === 0) return EMPTY_RULER_FRAME_EXTENTS;
  return {
    x: toExtents(
      visible.map((rect) => ({
        startPx: rect.left - topRulerRect.left,
        endPx: rect.left + rect.width - topRulerRect.left,
      })),
      topRulerRect.width,
    ),
    y: toExtents(
      visible.map((rect) => ({
        startPx: rect.top - leftRulerRect.top,
        endPx: rect.top + rect.height - leftRulerRect.top,
      })),
      leftRulerRect.height,
    ),
  };
};

const isSameAxis = (a: ReadonlyArray<RulerExtent>, b: ReadonlyArray<RulerExtent>): boolean =>
  a.length === b.length
  && a.every((extent, i) => extent.startPx === b[i]?.startPx && extent.endPx === b[i]?.endPx);

/** 두 축의 시작·끝점이 모두 같은지 비교한다. */
export const isSameRulerFrameExtents = (a: RulerFrameExtents, b: RulerFrameExtents): boolean =>
  a === b || (isSameAxis(a.x, b.x) && isSameAxis(a.y, b.y));

/** 한 프레임의 좌표계로 눈금을 매기는 구간 (서로 겹치지 않는다). */
export type RulerExtentRegion = RulerExtent & {
  /** 이 구간의 0mm 위치 = 소속 프레임의 시작점 (px) */
  originPx: number;
};

/**
 * 프레임 구간들을 겹치지 않는 눈금 구간으로 나눈다.
 *
 * 겹치는 부분은 더 나중에 시작한 프레임의 좌표계를 쓴다 — 모든 프레임의
 * 시작점에서 눈금이 0이 되고, 안쪽 프레임이 끝나면 바깥 프레임의 좌표로 돌아간다.
 */
export const computeRulerExtentRegions = (
  extents: ReadonlyArray<RulerExtent>,
): RulerExtentRegion[] => {
  const points = [...new Set(extents.flatMap(({ startPx, endPx }) => [startPx, endPx]))]
    .sort((a, b) => a - b);
  const regions: RulerExtentRegion[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const startPx = points[i]!;
    const endPx = points[i + 1]!;
    const origins = extents
      .filter((extent) => extent.startPx <= startPx && extent.endPx >= endPx)
      .map((extent) => extent.startPx);
    if (origins.length === 0) continue;
    const originPx = Math.max(...origins);
    const previous = regions[regions.length - 1];
    if (previous !== undefined && previous.originPx === originPx && previous.endPx === startPx) {
      previous.endPx = endPx;
    } else {
      regions.push({ originPx, startPx, endPx });
    }
  }
  return regions;
};
