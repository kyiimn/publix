import * as React from 'react';
import {
  collectPageGuideSnapCandidates,
  getMountedPages,
  snapPageGuideOffsetMm,
  type EditManager,
  type LayoutPageElement,
  type PageGuide,
  type SnapCandidateSet,
} from 'layout-element';
import type { ToolbarMode } from '../toolbar/editor-mode-toolbar';
import type { RulerAxis, RulerSegment } from './ruler-geometry';

const RULER_MARKER_HIT_PX = 5;
const CANVAS_GUIDE_HIT_PX = 4;

export type GuideDragPreview = {
  axis: 'x' | 'y';
  pageId: string;
  offsetMm: number;
  pxPerMm: number;
  bleedLeft: number;
  bleedRight: number;
  bleedTop: number;
  bleedBottom: number;
  clientX: number;
  clientY: number;
  pageRect: DOMRect;
};

export type GuideContextMenuState = {
  pageId: string;
  guide: PageGuide;
  clientX: number;
  clientY: number;
};

type ActiveGuideDrag = {
  mode: 'create' | 'move-existing';
  axis: 'x' | 'y';
  guideId: string | null;
  originPageId: string | null;
};

type UseGuideInteractionParams = {
  enabled: boolean;
  previewScrollRef: React.RefObject<HTMLDivElement | null>;
  docRef: React.RefObject<HTMLElement | null>;
  editManager: EditManager | null;
  previewScale: number;
  toolbarMode: ToolbarMode;
  showPlaceholderBorders: boolean;
  onShowPlaceholderBordersChange: (enabled: boolean) => void;
  horizontalSegments: ReadonlyArray<RulerSegment>;
  verticalSegments: ReadonlyArray<RulerSegment>;
};

const roundMm = (val: number): number => Math.round(val * 100) / 100;

const isPointerOverFrame = (event: Event): boolean => {
  const path = event.composedPath();
  for (const node of path) {
    if (!(node instanceof HTMLElement)) continue;
    if (node.localName === 'x-layout-frame') return true;
    if (node.classList?.contains('resize-handle') || node.classList?.contains('thread-port')) {
      return true;
    }
  }
  return false;
};

const isInsidePageWithBleed = (
  page: LayoutPageElement,
  rect: DOMRect,
  clientX: number,
  clientY: number,
  pxPerMm: number,
): boolean => {
  const minX = rect.left - (page.bleedLeft ?? 0) * pxPerMm;
  const maxX = rect.right + (page.bleedRight ?? 0) * pxPerMm;
  const minY = rect.top - (page.bleedTop ?? 0) * pxPerMm;
  const maxY = rect.bottom + (page.bleedBottom ?? 0) * pxPerMm;
  return clientX >= minX && clientX <= maxX && clientY >= minY && clientY <= maxY;
};

export const useGuideInteraction = ({
  enabled,
  previewScrollRef,
  docRef,
  editManager,
  previewScale,
  toolbarMode,
  showPlaceholderBorders,
  onShowPlaceholderBordersChange,
  horizontalSegments,
  verticalSegments,
}: UseGuideInteractionParams): {
  dragPreview: GuideDragPreview | null;
  contextMenu: GuideContextMenuState | null;
  closeContextMenu: () => void;
  canvasCursor: string | null;
  handleRulerPointerDown: (rulerAxis: RulerAxis, event: React.PointerEvent<HTMLCanvasElement>) => void;
  handleRulerContextMenu: (rulerAxis: RulerAxis, event: React.MouseEvent<HTMLCanvasElement>) => void;
  updateGuideOffset: (pageId: string, guideId: string, offsetMm: number) => void;
  toggleGuideLock: (pageId: string, guideId: string) => void;
  deleteGuide: (pageId: string, guideId: string) => void;
  clearPageGuides: (pageId: string) => void;
} => {
  const [dragPreview, setDragPreview] = React.useState<GuideDragPreview | null>(null);
  const [contextMenu, setContextMenu] = React.useState<GuideContextMenuState | null>(null);
  const [canvasCursor, setCanvasCursor] = React.useState<string | null>(null);

  const activeDragRef = React.useRef<ActiveGuideDrag | null>(null);
  const highlightedPageRef = React.useRef<LayoutPageElement | null>(null);

  const closeContextMenu = React.useCallback(() => setContextMenu(null), []);

  const clearHighlight = React.useCallback(() => {
    if (highlightedPageRef.current) {
      highlightedPageRef.current.setHighlightedGuideId(null);
      highlightedPageRef.current = null;
    }
    setCanvasCursor(null);
  }, []);

  const findGuideMarkerOnRuler = React.useCallback(
    (rulerAxis: RulerAxis, clientX: number, clientY: number, rulerRect: DOMRect): { pageId: string; guide: PageGuide } | null => {
      if (!showPlaceholderBorders) return null;
      const segments = rulerAxis === 'x' ? horizontalSegments : verticalSegments;
      const trackPx = rulerAxis === 'x' ? clientX - rulerRect.left : clientY - rulerRect.top;

      for (const seg of segments) {
        if (trackPx < seg.clipStartPx - RULER_MARKER_HIT_PX || trackPx > seg.clipEndPx + RULER_MARKER_HIT_PX) {
          continue;
        }
        const entries = seg.guideEntries
          ?? seg.guides.map((guide) => ({ pageId: seg.pageId, guide }));
        for (const entry of entries) {
          const posPx = seg.originPx + entry.guide.offsetMm * seg.pxPerMm;
          if (Math.abs(trackPx - posPx) <= RULER_MARKER_HIT_PX) {
            return { pageId: entry.pageId, guide: entry.guide };
          }
        }
      }
      return null;
    },
    [horizontalSegments, showPlaceholderBorders, verticalSegments],
  );

  const findCanvasGuideAtPoint = React.useCallback(
    (clientX: number, clientY: number): { page: LayoutPageElement; guide: PageGuide } | null => {
      if (!showPlaceholderBorders) return null;
      const pages = getMountedPages(docRef.current);
      for (const page of pages) {
        const rect = page.getBoundingClientRect();
        const pxPerMm = page.ppm * previewScale;
        if (pxPerMm <= 0) continue;
        if (!isInsidePageWithBleed(page, rect, clientX, clientY, pxPerMm)) continue;

        for (const guide of page.guides) {
          const guideScreenPos = guide.axis === 'x'
            ? rect.left + guide.offsetMm * pxPerMm
            : rect.top + guide.offsetMm * pxPerMm;
          const cursorCoord = guide.axis === 'x' ? clientX : clientY;
          if (Math.abs(cursorCoord - guideScreenPos) <= CANVAS_GUIDE_HIT_PX) {
            return { page, guide };
          }
        }
      }
      return null;
    },
    [docRef, previewScale, showPlaceholderBorders],
  );

  const resolveTargetPageForDrag = React.useCallback(
    (axis: 'x' | 'y', clientX: number, clientY: number, originPageId: string | null): { page: LayoutPageElement; rect: DOMRect; pxPerMm: number; inside: boolean } | null => {
      const pages = getMountedPages(docRef.current);
      if (pages.length === 0) return null;

      // 1. 커서 아래 페이지 우선 (bleed 포함)
      for (const page of pages) {
        const rect = page.getBoundingClientRect();
        const pxPerMm = page.ppm * previewScale;
        if (pxPerMm <= 0) continue;
        if (isInsidePageWithBleed(page, rect, clientX, clientY, pxPerMm)) {
          return { page, rect, pxPerMm, inside: true };
        }
      }

      // 2. 기존 가이드선 이동 중이면 원 소속 페이지 기준 프리뷰 유지 (outside 표시)
      if (originPageId) {
        const origin = pages.find((p) => p.id === originPageId);
        if (origin) {
          const rect = origin.getBoundingClientRect();
          const pxPerMm = origin.ppm * previewScale;
          if (pxPerMm > 0) return { page: origin, rect, pxPerMm, inside: false };
        }
      }

      // 3. 새 가이드선 생성 중에는 축 좌표가 겹치는 첫 페이지 기준으로 프리뷰
      for (const page of pages) {
        const rect = page.getBoundingClientRect();
        const pxPerMm = page.ppm * previewScale;
        if (pxPerMm <= 0) continue;
        const inCross = axis === 'x'
          ? clientY >= rect.top && clientY <= rect.bottom
          : clientX >= rect.left && clientX <= rect.right;
        if (inCross) return { page, rect, pxPerMm, inside: false };
      }

      return null;
    },
    [docRef, previewScale],
  );

  const startDrag = React.useCallback(
    (drag: ActiveGuideDrag) => {
      activeDragRef.current = drag;
      setContextMenu(null);
      const snapCache = new Map<string, SnapCandidateSet>();

      const getCachedCandidates = (page: LayoutPageElement): SnapCandidateSet | undefined => {
        if (!editManager) return undefined;
        const cached = snapCache.get(page.id);
        if (cached) return cached;
        const collected = collectPageGuideSnapCandidates(page, editManager);
        snapCache.set(page.id, collected);
        return collected;
      };

      const cleanupListeners = (): void => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onCancel);
        window.removeEventListener('keydown', onKeyDown, true);
        activeDragRef.current = null;
        snapCache.clear();
        setDragPreview(null);
        clearHighlight();
      };

      const onCancel = (): void => {
        cleanupListeners();
      };

      const onKeyDown = (keyEvent: KeyboardEvent): void => {
        if (keyEvent.key !== 'Escape') return;
        keyEvent.preventDefault();
        keyEvent.stopPropagation();
        cleanupListeners();
      };

      const onPointerMove = (moveEvent: PointerEvent): void => {
        const current = activeDragRef.current;
        if (!current) return;
        const target = resolveTargetPageForDrag(
          current.axis,
          moveEvent.clientX,
          moveEvent.clientY,
          current.originPageId,
        );
        if (!target) {
          setDragPreview(null);
          return;
        }
        const rawMm = current.axis === 'x'
          ? (moveEvent.clientX - target.rect.left) / target.pxPerMm
          : (moveEvent.clientY - target.rect.top) / target.pxPerMm;
        const snappedMm = editManager
          ? snapPageGuideOffsetMm(
              target.page,
              editManager,
              current.axis,
              rawMm,
              moveEvent.shiftKey,
              getCachedCandidates(target.page),
            )
          : roundMm(rawMm);
        setDragPreview({
          axis: current.axis,
          pageId: target.page.id,
          offsetMm: snappedMm,
          pxPerMm: target.pxPerMm,
          bleedLeft: target.page.bleedLeft ?? 0,
          bleedRight: target.page.bleedRight ?? 0,
          bleedTop: target.page.bleedTop ?? 0,
          bleedBottom: target.page.bleedBottom ?? 0,
          clientX: moveEvent.clientX,
          clientY: moveEvent.clientY,
          pageRect: target.rect,
        });
      };

      const onPointerUp = (upEvent: PointerEvent): void => {
        const current = activeDragRef.current;
        const target = current
          ? resolveTargetPageForDrag(
              current.axis,
              upEvent.clientX,
              upEvent.clientY,
              current.originPageId,
            )
          : null;
        const cached = target ? getCachedCandidates(target.page) : undefined;
        cleanupListeners();
        if (!current || !editManager) return;

        // 눈금자 영역 위에 드롭하면 생성 취소 / 기존 가이드선 삭제
        const scrollRect = previewScrollRef.current?.getBoundingClientRect();
        const droppedOnRuler = scrollRect
          ? upEvent.clientX < scrollRect.left || upEvent.clientY < scrollRect.top
          : false;

        if (current.mode === 'move-existing' && current.guideId && current.originPageId) {
          const pages = getMountedPages(docRef.current);
          const originPage = pages.find((p) => p.id === current.originPageId);
          if (!originPage) return;

          if (droppedOnRuler || !target || !target.inside) {
            const nextGuides = originPage.guides.filter((g) => g.id !== current.guideId);
            editManager.updatePageGuides(originPage.id, nextGuides);
            return;
          }

          const rawMm = current.axis === 'x'
            ? (upEvent.clientX - target.rect.left) / target.pxPerMm
            : (upEvent.clientY - target.rect.top) / target.pxPerMm;
          const nextMm = snapPageGuideOffsetMm(
            target.page,
            editManager,
            current.axis,
            rawMm,
            upEvent.shiftKey,
            cached,
          );

          if (target.page.id === originPage.id) {
            const nextGuides = originPage.guides.map((g) =>
              g.id === current.guideId ? { ...g, offsetMm: nextMm } : g,
            );
            editManager.updatePageGuides(originPage.id, nextGuides);
          } else {
            const removed = originPage.guides.filter((g) => g.id !== current.guideId);
            const moved = originPage.guides.find((g) => g.id === current.guideId);
            editManager.updatePageGuides(originPage.id, removed);
            if (moved) {
              editManager.updatePageGuides(target.page.id, [
                ...target.page.guides,
                { ...moved, offsetMm: nextMm },
              ]);
            }
          }
          return;
        }

        if (current.mode === 'create' && !droppedOnRuler && target && target.inside) {
          const rawMm = current.axis === 'x'
            ? (upEvent.clientX - target.rect.left) / target.pxPerMm
            : (upEvent.clientY - target.rect.top) / target.pxPerMm;
          const nextMm = snapPageGuideOffsetMm(
            target.page,
            editManager,
            current.axis,
            rawMm,
            upEvent.shiftKey,
            cached,
          );
          const newGuide: PageGuide = {
            id: `guide-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            axis: current.axis,
            offsetMm: nextMm,
          };
          editManager.updatePageGuides(target.page.id, [...target.page.guides, newGuide]);
          if (!showPlaceholderBorders) {
            onShowPlaceholderBordersChange(true);
          }
        }
      };

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onCancel);
      window.addEventListener('keydown', onKeyDown, true);
    },
    [
      clearHighlight,
      docRef,
      editManager,
      onShowPlaceholderBordersChange,
      previewScrollRef,
      resolveTargetPageForDrag,
      showPlaceholderBorders,
    ],
  );

  const handleRulerPointerDown = React.useCallback(
    (rulerAxis: RulerAxis, event: React.PointerEvent<HTMLCanvasElement>) => {
      if (!enabled || event.button !== 0) return;
      event.preventDefault();
      const rulerRect = event.currentTarget.getBoundingClientRect();
      const hit = findGuideMarkerOnRuler(rulerAxis, event.clientX, event.clientY, rulerRect);
      if (hit) {
        if (hit.guide.locked) return;
        const page = getMountedPages(docRef.current).find((p) => p.id === hit.pageId) ?? null;
        if (page) {
          page.setHighlightedGuideId(hit.guide.id);
          highlightedPageRef.current = page;
        }
        startDrag({
          mode: 'move-existing',
          axis: hit.guide.axis,
          guideId: hit.guide.id,
          originPageId: hit.pageId,
        });
        return;
      }

      startDrag({
        mode: 'create',
        axis: rulerAxis === 'x' ? 'y' : 'x',
        guideId: null,
        originPageId: null,
      });
    },
    [docRef, enabled, findGuideMarkerOnRuler, startDrag],
  );

  const handleRulerContextMenu = React.useCallback(
    (rulerAxis: RulerAxis, event: React.MouseEvent<HTMLCanvasElement>) => {
      if (!enabled) return;
      const rulerRect = event.currentTarget.getBoundingClientRect();
      const hit = findGuideMarkerOnRuler(rulerAxis, event.clientX, event.clientY, rulerRect);
      if (!hit) return;
      event.preventDefault();
      event.stopPropagation();
      setContextMenu({
        pageId: hit.pageId,
        guide: hit.guide,
        clientX: event.clientX,
        clientY: event.clientY,
      });
    },
    [enabled, findGuideMarkerOnRuler],
  );

  // 경로 B: 캔버스 빈 영역에서 직접 가이드선 호버/드래그/우클릭
  React.useEffect(() => {
    const scrollEl = previewScrollRef.current;
    if (!enabled || !scrollEl) {
      clearHighlight();
      return;
    }

    const canDirectManipulate =
      showPlaceholderBorders
      && (toolbarMode === 'select' || toolbarMode === 'layout-edit');

    const onPointerMove = (event: PointerEvent): void => {
      if (activeDragRef.current) return;
      if (!canDirectManipulate || isPointerOverFrame(event)) {
        clearHighlight();
        return;
      }
      const hit = findCanvasGuideAtPoint(event.clientX, event.clientY);
      if (!hit || hit.guide.locked) {
        clearHighlight();
        return;
      }
      if (highlightedPageRef.current && highlightedPageRef.current !== hit.page) {
        highlightedPageRef.current.setHighlightedGuideId(null);
      }
      hit.page.setHighlightedGuideId(hit.guide.id);
      highlightedPageRef.current = hit.page;
      setCanvasCursor(hit.guide.axis === 'x' ? 'ew-resize' : 'ns-resize');
    };

    const onPointerDown = (event: PointerEvent): void => {
      if (event.button !== 0 || !canDirectManipulate) return;
      if (isPointerOverFrame(event)) return;
      const hit = findCanvasGuideAtPoint(event.clientX, event.clientY);
      if (!hit || hit.guide.locked) return;
      event.preventDefault();
      event.stopPropagation();
      hit.page.setHighlightedGuideId(hit.guide.id);
      highlightedPageRef.current = hit.page;
      startDrag({
        mode: 'move-existing',
        axis: hit.guide.axis,
        guideId: hit.guide.id,
        originPageId: hit.page.id,
      });
    };

    // LayoutSelectionController / LayoutEditController / InsertController는 mousedown을 사용하므로
    // pointerdown과 함께 후속 mousedown 전파도 차단해 마퀴 선택 동시 발화를 방지한다.
    const onMouseDown = (event: MouseEvent): void => {
      if (event.button !== 0 || !canDirectManipulate) return;
      if (activeDragRef.current) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (isPointerOverFrame(event)) return;
      const hit = findCanvasGuideAtPoint(event.clientX, event.clientY);
      if (!hit || hit.guide.locked) return;
      event.preventDefault();
      event.stopPropagation();
    };

    const onContextMenu = (event: MouseEvent): void => {
      if (!showPlaceholderBorders || isPointerOverFrame(event)) return;
      const hit = findCanvasGuideAtPoint(event.clientX, event.clientY);
      if (!hit) return;
      event.preventDefault();
      event.stopPropagation();
      setContextMenu({
        pageId: hit.page.id,
        guide: hit.guide,
        clientX: event.clientX,
        clientY: event.clientY,
      });
    };

    scrollEl.addEventListener('pointermove', onPointerMove);
    scrollEl.addEventListener('pointerdown', onPointerDown, true);
    scrollEl.addEventListener('mousedown', onMouseDown, true);
    scrollEl.addEventListener('contextmenu', onContextMenu, true);
    return () => {
      scrollEl.removeEventListener('pointermove', onPointerMove);
      scrollEl.removeEventListener('pointerdown', onPointerDown, true);
      scrollEl.removeEventListener('mousedown', onMouseDown, true);
      scrollEl.removeEventListener('contextmenu', onContextMenu, true);
      clearHighlight();
    };
  }, [
    clearHighlight,
    enabled,
    findCanvasGuideAtPoint,
    previewScrollRef,
    showPlaceholderBorders,
    startDrag,
    toolbarMode,
  ]);

  // 컨텍스트 메뉴 외부 클릭 시 닫기
  React.useEffect(() => {
    if (!contextMenu) return;
    const onDown = (event: MouseEvent): void => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('[data-guide-context-menu]')) return;
      setContextMenu(null);
    };
    window.addEventListener('mousedown', onDown, true);
    return () => window.removeEventListener('mousedown', onDown, true);
  }, [contextMenu]);

  const updateGuideOffset = React.useCallback(
    (pageId: string, guideId: string, offsetMm: number) => {
      if (!editManager || !Number.isFinite(offsetMm)) return;
      const page = getMountedPages(docRef.current).find((p) => p.id === pageId);
      if (!page) return;
      const next = page.guides.map((g) =>
        g.id === guideId ? { ...g, offsetMm: roundMm(offsetMm) } : g,
      );
      editManager.updatePageGuides(pageId, next);
    },
    [docRef, editManager],
  );

  const toggleGuideLock = React.useCallback(
    (pageId: string, guideId: string) => {
      if (!editManager) return;
      const page = getMountedPages(docRef.current).find((p) => p.id === pageId);
      if (!page) return;
      const next = page.guides.map((g) => {
        if (g.id !== guideId) return g;
        if (g.locked) {
          const { locked: _l, ...rest } = g;
          return rest;
        }
        return { ...g, locked: true };
      });
      editManager.updatePageGuides(pageId, next);
    },
    [docRef, editManager],
  );

  const deleteGuide = React.useCallback(
    (pageId: string, guideId: string) => {
      if (!editManager) return;
      const page = getMountedPages(docRef.current).find((p) => p.id === pageId);
      if (!page) return;
      const next = page.guides.filter((g) => g.id !== guideId);
      editManager.updatePageGuides(pageId, next);
    },
    [docRef, editManager],
  );

  const clearPageGuides = React.useCallback(
    (pageId: string) => {
      if (!editManager) return;
      editManager.updatePageGuides(pageId, []);
    },
    [editManager],
  );

  return {
    dragPreview,
    contextMenu,
    closeContextMenu,
    canvasCursor,
    handleRulerPointerDown,
    handleRulerContextMenu,
    updateGuideOffset,
    toggleGuideLock,
    deleteGuide,
    clearPageGuides,
  };
};
