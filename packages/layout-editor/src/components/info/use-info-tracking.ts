import * as React from 'react';
import { areStructuredValuesEqual } from 'layout-element/engine';
import type {
  EditManager,
  EditManagerEvent,
  EditManagerEventType,
  InsertPreviewDetail,
  LayoutPreviewDetail,
} from 'layout-element/react';
import { FRAME_GEOMETRY_EVENTS, roundMm } from '../ruler';
import { readInfoFrameContent, type InfoFrameContent } from './frame-content';
import {
  readInfoFrameSize,
  readInfoPointer,
  resolveInfoFrames,
  type InfoFrameSize,
  type InfoPoint,
  type InfoPointer,
} from './frame-info';

/** 정보 패널의 실시간 값. */
export type InfoTracking = {
  frameSize: InfoFrameSize | null;
  content: InfoFrameContent | null;
  pointer: InfoPointer | null;
  insertPreview: InsertPreviewDetail | null;
};

const EMPTY_TRACKING: InfoTracking = { frameSize: null, content: null, pointer: null, insertPreview: null };

/** 프레임 기하는 그대로지만 글자 수·이미지 배율을 바꾸는 이벤트. */
const FRAME_CONTENT_EVENTS: readonly EditManagerEventType[] = [
  'styleChange',
  'imageMove',
  'imageResize',
  'imagePropertyChange',
];

type UseInfoTrackingParams = {
  /** 패널이 화면에 보일 때만 추적한다. */
  enabled: boolean;
  manager: EditManager | null;
  scrollRef: React.RefObject<HTMLElement | null>;
  previewScale: number;
  /** undo/redo처럼 이벤트 없이 바뀌는 문서 데이터 (참조 변경 시 재계산). */
  documentData: unknown;
};

const isInsideRect = (rect: DOMRect, x: number, y: number): boolean =>
  x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;

const isSamePoint = (a: InfoPoint | null, b: InfoPoint | null): boolean =>
  a === b || (a !== null && b !== null && roundMm(a.xMm) === roundMm(b.xMm) && roundMm(a.yMm) === roundMm(b.yMm));

const isSamePointer = (a: InfoPointer | null, b: InfoPointer | null): boolean =>
  a === b || (
    a !== null && b !== null
    && a.pageId === b.pageId
    && isSamePoint(a.page, b.page)
    && isSamePoint(a.frame, b.frame)
  );

const isSameTracking = (a: InfoTracking, b: InfoTracking): boolean =>
  isSamePointer(a.pointer, b.pointer)
  && areStructuredValuesEqual(a.frameSize, b.frameSize)
  && areStructuredValuesEqual(a.content, b.content)
  && areStructuredValuesEqual(a.insertPreview, b.insertPreview);

/** 이동·회전만 있는 프리뷰인지 판정한다 — 크기가 같으면 내용(글자 수·배율)을 다시 읽지 않는다. */
const isSamePreviewSize = (
  prev: LayoutPreviewDetail | null,
  next: LayoutPreviewDetail | null,
): boolean => {
  if (prev === next) return true;
  if (next === null) return false;
  if (prev !== null) {
    return prev.target === next.target
      && prev.position === next.position
      && roundMm(prev.width) === roundMm(next.width)
      && roundMm(prev.height) === roundMm(next.height);
  }
  const targetPos = next.target.position ?? 'static';
  if (next.position !== targetPos) return false;
  const targetW = targetPos === 'static'
    ? (next.target.engine?.crossPageSpan?.totalColumns ?? next.target.width)
    : next.target.absWidth;
  const targetH = targetPos === 'static' ? next.target.height : next.target.absHeight;
  return roundMm(next.width) === roundMm(targetW) && roundMm(next.height) === roundMm(targetH);
};

/**
 * 프레임 크기·내용·마우스 위치·그리는 중 크기를 추적한다.
 *
 * 상태를 패널 안에 두어 마우스 이동이 `LayoutEditor`를 다시 렌더하지 않게 하고,
 * 모든 입력을 화면 프레임당 1회로 합쳐 값이 바뀐 때만 갱신한다.
 */
export const useInfoTracking = ({
  enabled,
  manager,
  scrollRef,
  previewScale,
  documentData,
}: UseInfoTrackingParams): InfoTracking => {
  const [tracking, setTracking] = React.useState<InfoTracking>(EMPTY_TRACKING);
  const scheduleRef = React.useRef<() => void>(() => {});
  const schedulePointerRef = React.useRef<() => void>(() => {});

  React.useEffect(() => {
    if (!enabled || manager === null) {
      setTracking(EMPTY_TRACKING);
      return;
    }

    let rafId: number | null = null;
    let client: { x: number; y: number } | null = null;
    let insertPreview: InsertPreviewDetail | null = null;
    let layoutPreview: LayoutPreviewDetail | null = null;
    // 긴 스토리의 글자 수를 마우스 이동마다 다시 세지 않도록 내용은 필요할 때만 읽는다.
    let contentStale = true;
    let lastTracking: InfoTracking = EMPTY_TRACKING;
    setTracking(EMPTY_TRACKING);

    const measure = (): void => {
      rafId = null;
      const frames = resolveInfoFrames(manager);
      const next: InfoTracking = {
        frameSize: readInfoFrameSize(frames, layoutPreview),
        content: contentStale ? readInfoFrameContent(frames) : lastTracking.content,
        pointer: client !== null ? readInfoPointer(manager, frames, client.x, client.y) : null,
        insertPreview,
      };
      contentStale = false;
      if (isSameTracking(lastTracking, next)) return;
      lastTracking = next;
      setTracking(next);
    };
    const schedulePointer = (): void => {
      rafId ??= requestAnimationFrame(measure);
    };
    const schedule = (): void => {
      contentStale = true;
      schedulePointer();
    };
    const clearPointer = (): void => {
      if (client === null) return;
      client = null;
      schedulePointer();
    };
    const handlePointerMove = (event: PointerEvent): void => {
      const scrollEl = scrollRef.current;
      if (scrollEl === null) return;
      // 누른 채 이동하면 이벤트 대상이 눈금자 등에 묶이므로 위치만으로 판정한다.
      const overCanvas = isInsideRect(scrollEl.getBoundingClientRect(), event.clientX, event.clientY)
        && (event.buttons !== 0 || (event.target instanceof Node && scrollEl.contains(event.target)));
      if (!overCanvas && client === null) return;
      client = overCanvas ? { x: event.clientX, y: event.clientY } : null;
      schedulePointer();
    };
    const handleInsertPreview = (event: EditManagerEvent): void => {
      insertPreview = event.insertPreviewDetail ?? null;
      // 새 프레임을 그리는 동안은 선택 프레임의 내용이 바뀌지 않는다.
      schedulePointer();
    };
    const handleLayoutPreview = (event: EditManagerEvent): void => {
      const nextPreview = event.layoutPreviewDetail ?? null;
      const sizeUnchanged = isSamePreviewSize(layoutPreview, nextPreview);
      layoutPreview = nextPreview;
      if (sizeUnchanged) schedulePointer();
      else schedule();
    };
    const handleClearLayoutPreview = (): void => {
      layoutPreview = null;
      schedule();
    };
    const resolveListener = (type: (typeof FRAME_GEOMETRY_EVENTS)[number]): ((event: EditManagerEvent) => void) => {
      if (type === 'layoutPreview') return handleLayoutPreview;
      if (type === 'layoutMove' || type === 'layoutResize' || type === 'layoutSelectionChange' || type === 'modeChange') {
        return handleClearLayoutPreview;
      }
      return schedule;
    };
    scheduleRef.current = schedule;
    schedulePointerRef.current = schedulePointer;
    schedule();

    for (const type of FRAME_GEOMETRY_EVENTS) manager.addEventListener(type, resolveListener(type));
    for (const type of FRAME_CONTENT_EVENTS) manager.addEventListener(type, schedule);
    manager.addEventListener('insertPreview', handleInsertPreview);
    window.addEventListener('pointermove', handlePointerMove, { capture: true, passive: true });
    window.addEventListener('blur', clearPointer);
    document.documentElement.addEventListener('pointerleave', clearPointer);
    const scrollEl = scrollRef.current;
    scrollEl?.addEventListener('scroll', schedulePointer, { passive: true });
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedulePointer) : null;
    if (scrollEl !== null) observer?.observe(scrollEl);

    return () => {
      scheduleRef.current = () => {};
      schedulePointerRef.current = () => {};
      for (const type of FRAME_GEOMETRY_EVENTS) manager.removeEventListener(type, resolveListener(type));
      for (const type of FRAME_CONTENT_EVENTS) manager.removeEventListener(type, schedule);
      manager.removeEventListener('insertPreview', handleInsertPreview);
      window.removeEventListener('pointermove', handlePointerMove, { capture: true });
      window.removeEventListener('blur', clearPointer);
      document.documentElement.removeEventListener('pointerleave', clearPointer);
      scrollEl?.removeEventListener('scroll', schedulePointer);
      observer?.disconnect();
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [enabled, manager, scrollRef]);

  React.useEffect(() => {
    schedulePointerRef.current();
  }, [previewScale]);

  React.useEffect(() => {
    scheduleRef.current();
  }, [documentData]);

  return tracking;
};
