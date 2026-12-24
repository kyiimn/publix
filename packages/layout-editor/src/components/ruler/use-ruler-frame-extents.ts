import * as React from 'react';
import type { EditManager, EditManagerEventType } from 'layout-element/react';
import {
  computeRulerFrameExtents,
  EMPTY_RULER_FRAME_EXTENTS,
  isSameRulerFrameExtents,
  resolveRulerExtentTargets,
  type RulerFrameExtents,
} from './ruler-frame-extents';

/** 표시 대상 또는 프레임 기하를 바꾸는 이벤트. */
export const FRAME_GEOMETRY_EVENTS: ReadonlyArray<EditManagerEventType> = [
  'layoutSelectionChange',
  'focusChange',
  'noteFocusChange',
  'modeChange',
  'layoutPreview',
  'layoutMove',
  'layoutResize',
  'layoutAdd',
  'layoutRemove',
  'framePropertyChange',
  'alignChange',
  'threadChange',
  'textChange',
  'documentMutation',
];

type UseRulerFrameExtentsParams = {
  enabled: boolean;
  manager: EditManager | null;
  topRulerRef: React.RefObject<HTMLElement | null>;
  leftRulerRef: React.RefObject<HTMLElement | null>;
  scrollRef: React.RefObject<HTMLElement | null>;
  previewScale: number;
  /** undo/redo처럼 이벤트 없이 바뀌는 문서 데이터 (참조 변경 시 재계산). */
  documentData: unknown;
};

/**
 * 선택·포커스 프레임의 눈금자 시작·끝점을 추적한다.
 *
 * 편집 이벤트·스크롤·크기 변경을 프레임당 1회로 합쳐 재계산하며,
 * 결과가 같으면 상태 참조를 유지한다.
 */
export const useRulerFrameExtents = ({
  enabled,
  manager,
  topRulerRef,
  leftRulerRef,
  scrollRef,
  previewScale,
  documentData,
}: UseRulerFrameExtentsParams): RulerFrameExtents => {
  const [extents, setExtents] = React.useState<RulerFrameExtents>(EMPTY_RULER_FRAME_EXTENTS);
  const scheduleRef = React.useRef<() => void>(() => {});

  React.useEffect(() => {
    if (!enabled || manager === null) {
      setExtents(EMPTY_RULER_FRAME_EXTENTS);
      return;
    }

    let rafId: number | null = null;
    const schedule = (): void => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        const topEl = topRulerRef.current;
        const leftEl = leftRulerRef.current;
        if (topEl === null || leftEl === null) return;
        const next = computeRulerFrameExtents(
          resolveRulerExtentTargets(manager).map((el) => el.getBoundingClientRect()),
          topEl.getBoundingClientRect(),
          leftEl.getBoundingClientRect(),
        );
        setExtents((prev) => (isSameRulerFrameExtents(prev, next) ? prev : next));
      });
    };
    scheduleRef.current = schedule;
    schedule();

    for (const type of FRAME_GEOMETRY_EVENTS) manager.addEventListener(type, schedule);
    const scrollEl = scrollRef.current;
    scrollEl?.addEventListener('scroll', schedule, { passive: true });
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
    if (scrollEl !== null) observer?.observe(scrollEl);

    return () => {
      scheduleRef.current = () => {};
      for (const type of FRAME_GEOMETRY_EVENTS) manager.removeEventListener(type, schedule);
      scrollEl?.removeEventListener('scroll', schedule);
      observer?.disconnect();
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [enabled, manager, topRulerRef, leftRulerRef, scrollRef]);

  React.useEffect(() => {
    scheduleRef.current();
  }, [previewScale, documentData]);

  return extents;
};
