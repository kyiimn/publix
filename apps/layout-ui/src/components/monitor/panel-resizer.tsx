import * as React from 'react';
import { cn } from '@/lib/utils';

const HANDLE_WIDTH = 4;
const MIN_PANEL_FRACTION = 0.15;

type PanelResizerProps = {
  /** Current left-panel width in pixels. */
  leftWidth: number;
  /** Called with the new left-panel width on every pointer move. */
  onLeftWidthChange: (width: number) => void;
  /** Total available width (container width). Defaults to window innerWidth. */
  containerWidth: number;
  /** Minimum left-panel width in pixels. Defaults to 200. */
  minLeft?: number;
  /** Minimum right-panel width in pixels. Defaults to 200. */
  minRight?: number;
  className?: string;
};

/**
 * Vertical handle that allows resizing a left/right panel split.
 * Uses pointer capture so the drag continues even when the pointer leaves the handle.
 *
 * @param props - {@link PanelResizerProps}
 * @returns The rendered resize handle element.
 *
 * @example
 * ```tsx
 * const [leftWidth, setLeftWidth] = React.useState(480);
 * <PanelResizer leftWidth={leftWidth} onLeftWidthChange={setLeftWidth} containerWidth={960} />
 * ```
 */
export function PanelResizer({
  leftWidth,
  onLeftWidthChange,
  containerWidth,
  minLeft = 200,
  minRight = 200,
  className,
}: PanelResizerProps): React.ReactElement {
  const [active, setActive] = React.useState(false);

  const handlePointerDown = React.useCallback((e: React.PointerEvent<HTMLDivElement>): void => {
    setActive(true);
    (e.target as HTMLDivElement).setPointerCapture(e.pointerId);
  }, []);

  const handlePointerMove = React.useCallback(
    (e: React.PointerEvent<HTMLDivElement>): void => {
      if (!active) return;
      const next = Math.max(minLeft, Math.min(containerWidth - minRight, e.clientX));
      onLeftWidthChange(next);
    },
    [active, containerWidth, minLeft, minRight, onLeftWidthChange],
  );

  const handlePointerUp = React.useCallback((e: React.PointerEvent<HTMLDivElement>): void => {
    setActive(false);
    (e.target as HTMLDivElement).releasePointerCapture(e.pointerId);
  }, []);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      className={cn(
        'shrink-0 cursor-col-resize transition-colors',
        active ? 'bg-primary' : 'hover:bg-primary/60 bg-border',
        className,
      )}
      style={{ width: HANDLE_WIDTH }}
    />
  );
}

export { MIN_PANEL_FRACTION, HANDLE_WIDTH };