import * as React from 'react';
import { cn } from '../../lib/utils';

/**
 * Split orientation of the {@link SplitPaneBar}.
 *
 * - `'horizontal'` — a thin vertical strip between a left and a right pane (drag left/right).
 * - `'vertical'` — a thin horizontal strip between a top and a bottom pane (drag up/down).
 */
export type SplitPaneBarOrientation = 'horizontal' | 'vertical';

/**
 * Props for the {@link SplitPaneBar}.
 */
export type SplitPaneBarProps = {
  /**
   * Called with the latest pointer coordinate while dragging.
   * For `'horizontal'` orientation this is `clientX`; for `'vertical'` it is `clientY`.
   * The parent converts the coordinate into a pane width/height or a ratio.
   */
  onResize: (client: number) => void;
  /**
   * Split orientation. `'horizontal'` = left/right panes, `'vertical'` = top/bottom panes.
   * Defaults to `'horizontal'` (backward-compatible with existing callers).
   */
  orientation?: SplitPaneBarOrientation;
  /** Additional className for the drag strip. */
  className?: string;
};

/**
 * A thin, pointer-captured drag strip that resizes an adjacent pane split.
 *
 * Supports two orientations via the `orientation` prop:
 * - `'horizontal'` renders a vertical strip (`cursor-col-resize`) and reports `clientX`.
 * - `'vertical'` renders a horizontal strip (`cursor-row-resize`) and reports `clientY`.
 *
 * Pointer capture keeps the drag alive even when the pointer leaves the strip.
 *
 * @param props - {@link SplitPaneBarProps}
 * @returns The rendered resize strip element.
 * @throws 없음 — 이 컴포넌트는 예외를 던지지 않는다.
 *
 * @example
 * ```tsx
 * // Left/right split
 * <SplitPaneBar onResize={(clientX) => setLeftWidth(clientX - containerLeft)} />
 *
 * // Top/bottom split
 * <SplitPaneBar
 *   orientation="vertical"
 *   onResize={(clientY) => setTopRatio((clientY - top) / height)}
 * />
 * ```
 */
export const SplitPaneBar = ({
  onResize,
  orientation = 'horizontal',
  className,
}: SplitPaneBarProps): React.ReactElement => {
  const [active, setActive] = React.useState(false);
  const isVertical = orientation === 'vertical';

  const handlePointerDown = React.useCallback((e: React.PointerEvent<HTMLDivElement>): void => {
    setActive(true);
    (e.target as HTMLDivElement).setPointerCapture(e.pointerId);
  }, []);

  const handlePointerMove = React.useCallback((e: React.PointerEvent<HTMLDivElement>): void => {
    if (!active) return;
    onResize(isVertical ? e.clientY : e.clientX);
  }, [active, isVertical, onResize]);

  const handlePointerUp = React.useCallback((e: React.PointerEvent<HTMLDivElement>): void => {
    setActive(false);
    (e.target as HTMLDivElement).releasePointerCapture(e.pointerId);
  }, []);

  return (
    <div
      role="separator"
      aria-orientation={isVertical ? 'horizontal' : 'vertical'}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      className={cn(
        'shrink-0 transition-colors',
        isVertical
          ? 'h-1.5 w-full cursor-row-resize'
          : 'w-1.5 self-stretch cursor-col-resize',
        active ? 'bg-primary' : 'bg-border hover:bg-primary/60',
        className,
      )}
    />
  );
};
