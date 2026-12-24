import * as React from 'react';
import { cn } from '../../lib/utils';

/** 클릭·더블클릭의 손떨림을 드래그로 보지 않기 위한 최소 이동 거리(px). */
const DRAG_THRESHOLD_PX = 3;
/** 방향키 1회 이동량(px). */
const KEY_STEP_PX = 8;
/** Shift+방향키 1회 이동량(px). */
const KEY_STEP_LARGE_PX = 32;

/** 드래그 시작 시점의 기준값. */
type DragState = {
  readonly pointerId: number;
  readonly startX: number;
  readonly startWidth: number;
  readonly startOpen: boolean;
  /** 이 드래그가 마지막으로 요청한 열림 상태 — 재렌더 전 중복 요청을 막는다. */
  open: boolean;
  /** 이 드래그가 마지막으로 요청한 폭. */
  width: number;
  moved: boolean;
};

/** {@link PaneSash}의 props. */
export type PaneSashProps = {
  /** 크기를 조절할 패널이 경계선의 어느 쪽에 있는지. */
  paneSide: 'left' | 'right';
  /** 펼친 상태의 패널 폭(px). 접힌 동안에도 유지된다. */
  width: number;
  /** 최소 폭(px). */
  minWidth: number;
  /** 최대 폭(px). */
  maxWidth: number;
  /** 더블클릭 시 복원할 기본 폭(px). */
  defaultWidth: number;
  /** 패널 열림 여부. */
  open: boolean;
  /** 드래그 폭이 이 값보다 작아지면 접는다(px). `minWidth`보다 작아야 한다. */
  collapseWidth: number;
  /** 폭 변경 요청 — 드래그 중 연속 호출된다. */
  onWidthChange: (width: number) => void;
  /** 조작이 끝나 폭이 확정됐을 때 1회 호출된다 (저장 용도). */
  onWidthCommit?: (width: number) => void;
  /** 열림 상태 변경 요청. */
  onOpenChange: (open: boolean) => void;
  /** 드래그 시작·종료 알림 — 폭 전환 애니메이션을 끄는 데 쓴다. */
  onDraggingChange?: (dragging: boolean) => void;
  /** 접근성 이름. */
  'aria-label': string;
  /** 접힌 상태의 `aria-valuetext` 기본 문구. */
  collapsedValueText?: string;
  /** 크기를 조절하는 패널 요소의 id. */
  'aria-controls'?: string;
  className?: string;
};

/**
 * 1px 경계선으로 보이는 패널 크기 조절 바.
 *
 * 화면에는 1px만 차지하고, 패널 쪽으로 치우친 8px 투명 영역이 포인터를 받는다.
 * 드래그·접힘 스냅·더블클릭 초기화·`Esc` 취소·키보드 조작을 모두 소유한다.
 *
 * `<div>`가 아니라 `<button role="separator">`인 이유: 편집 엔진은 window 캡처
 * 단계에서 `Tab`을 가로채되 활성 요소가 버튼이면 양보한다. `<div>`면 포커스가
 * 경계선에 갇힌다.
 *
 * @param props - {@link PaneSashProps}
 * @returns 크기 조절 바 요소
 * @throws 없음
 * @example
 * ```tsx
 * <PaneSash
 *   paneSide="right" width={width} minWidth={320} maxWidth={560} defaultWidth={400}
 *   open={open} collapseWidth={200}
 *   onWidthChange={setWidth} onOpenChange={setOpen}
 *   aria-label="사이드바 너비 조절"
 * />
 * ```
 */
export const PaneSash = ({
  paneSide,
  width,
  minWidth,
  maxWidth,
  defaultWidth,
  open,
  collapseWidth,
  onWidthChange,
  onWidthCommit,
  onOpenChange,
  onDraggingChange,
  collapsedValueText = '접힘',
  className,
  ...aria
}: PaneSashProps): React.ReactElement => {
  const [pointerActive, setPointerActive] = React.useState(false);
  const [dragging, setDragging] = React.useState(false);
  const buttonRef = React.useRef<HTMLButtonElement | null>(null);
  const dragRef = React.useRef<DragState | null>(null);
  /** 포인터가 오른쪽으로 갈 때 패널이 넓어지면 1, 좁아지면 -1. */
  const direction = paneSide === 'left' ? 1 : -1;

  const clampWidth = (value: number): number =>
    Math.round(Math.max(minWidth, Math.min(maxWidth, value)));

  const requestOpen = (drag: DragState, next: boolean): void => {
    if (drag.open === next) return;
    drag.open = next;
    onOpenChange(next);
  };

  const requestWidth = (drag: DragState, next: number): void => {
    if (drag.width === next) return;
    drag.width = next;
    onWidthChange(next);
  };

  const releaseCapture = (pointerId: number): void => {
    const button = buttonRef.current;
    if (!button || typeof button.releasePointerCapture !== 'function') return;
    try {
      button.releasePointerCapture(pointerId);
    } catch {
      // 이미 해제됐거나 합성 이벤트로 캡처가 없는 경우 무시한다.
    }
  };

  const endDrag = (canceled: boolean, pointerId?: number): void => {
    const drag = dragRef.current;
    if (!drag) return;
    if (pointerId !== undefined && drag.pointerId !== pointerId) return;
    dragRef.current = null;
    setPointerActive(false);
    setDragging(false);
    if (canceled) {
      releaseCapture(drag.pointerId);
    }
    if (!drag.moved) return;
    onDraggingChange?.(false);
    if (canceled) {
      requestWidth(drag, drag.startWidth);
      requestOpen(drag, drag.startOpen);
      return;
    }
    if (!drag.open) {
      // 접으면서 지나온 최소 폭이 아니라 드래그 전 폭으로 다시 펼쳐지게 한다.
      requestWidth(drag, drag.startWidth);
      return;
    }
    onWidthCommit?.(drag.width);
  };

  // Esc 리스너가 항상 최신 props로 취소하도록 매 렌더의 endDrag를 보관한다.
  const endDragRef = React.useRef(endDrag);
  React.useEffect(() => {
    endDragRef.current = endDrag;
  });

  React.useEffect(() => {
    if (!pointerActive) return;
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      // 편집기의 Esc(모드 해제)까지 실행되지 않도록 캡처 단계에서 끝낸다.
      event.preventDefault();
      event.stopImmediatePropagation();
      endDragRef.current(true);
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return (): void => window.removeEventListener('keydown', handleKeyDown, true);
  }, [pointerActive]);

  const handlePointerDown = (event: React.PointerEvent<HTMLButtonElement>): void => {
    if (event.button !== 0 || dragRef.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: width,
      startOpen: open,
      open,
      width,
      moved: false,
    };
    setPointerActive(true);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLButtonElement>): void => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const delta = event.clientX - drag.startX;
    if (!drag.moved) {
      if (Math.abs(delta) < DRAG_THRESHOLD_PX) return;
      drag.moved = true;
      setDragging(true);
      onDraggingChange?.(true);
    }
    const next = (drag.startOpen ? drag.startWidth : 0) + delta * direction;
    if (next < collapseWidth) {
      requestOpen(drag, false);
      return;
    }
    requestWidth(drag, clampWidth(next));
    requestOpen(drag, true);
  };

  const commitWidth = (next: number): void => {
    onWidthChange(next);
    onWidthCommit?.(next);
  };

  const handleDoubleClick = (): void => {
    commitWidth(defaultWidth);
    if (!open) onOpenChange(true);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const step = event.shiftKey ? KEY_STEP_LARGE_PX : KEY_STEP_PX;
    let action: (() => void) | null = null;
    if (event.key === 'Enter') action = (): void => onOpenChange(!open);
    else if (event.key === 'ArrowLeft') action = (): void => commitWidth(clampWidth(width - step * direction));
    else if (event.key === 'ArrowRight') action = (): void => commitWidth(clampWidth(width + step * direction));
    else if (event.key === 'Home') action = (): void => commitWidth(minWidth);
    else if (event.key === 'End') action = (): void => commitWidth(maxWidth);
    if (!action) return;
    // 편집기의 방향키 프레임 이동 단축키(window)로 전달되지 않게 한다.
    event.preventDefault();
    event.stopPropagation();
    if (open || event.key === 'Enter') action();
  };

  return (
    <button
      ref={buttonRef}
      type="button"
      role="separator"
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={maxWidth}
      aria-valuenow={open ? width : 0}
      aria-valuetext={open ? `${width}px` : collapsedValueText}
      {...aria}
      data-slot="pane-sash"
      data-dragging={dragging || undefined}
      // 포커스를 옮기지 않아 진행 중인 텍스트 편집이 풀리지 않는다.
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(event) => endDrag(false, event.pointerId)}
      onPointerCancel={(event) => endDrag(true, event.pointerId)}
      onLostPointerCapture={(event) => endDrag(false, event.pointerId)}
      onDoubleClick={handleDoubleClick}
      onKeyDown={handleKeyDown}
      className={cn(
        'relative z-10 w-px shrink-0 cursor-col-resize touch-none self-stretch bg-border outline-none select-none',
        // 포인터를 받는 8px 투명 영역 — 반대쪽(캔버스 스크롤바)은 2px만 침범한다.
        'before:absolute before:inset-y-0 before:w-2',
        paneSide === 'right' ? 'before:-left-0.5' : 'before:-right-0.5',
        // 호버·드래그·키보드 포커스 강조선 — 크기 조절 대상 패널 쪽으로 확장한다.
        'after:absolute after:inset-y-0 after:w-0.5 after:bg-primary/60 after:opacity-0 after:transition-opacity',
        paneSide === 'right' ? 'after:left-0' : 'after:right-0',
        'hover:after:opacity-100 hover:after:delay-150',
        'focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:after:opacity-100',
        'data-dragging:after:bg-primary data-dragging:after:opacity-100 data-dragging:after:delay-0',
        className,
      )}
    />
  );
};
