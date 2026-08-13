import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * Width (px) of the resize handle in the visible state.
 */
export const RESIZER_WIDTH = 4;

/**
 * Sidebar open/close animation duration (ms). Applied to both the resizer
 * width transition and the sidebar width transition so they stay in sync.
 */
export const SIDEBAR_TRANSITION_MS = 200;

/**
 * Props for the {@link SidebarResizer} component.
 */
export type SidebarResizerProps = {
  /** Whether the sidebar (and thus the resizer) is currently visible. */
  visible: boolean;
  /** Whether width transition animation is active. When `false`, the width changes instantly. */
  animating: boolean;
  /** Called once when a drag gesture starts (pointer down on the handle). */
  onResizeStart: () => void;
  /** Called with the latest `clientX` while dragging. The parent computes the new width from it. */
  onResize: (clientX: number) => void;
};

/**
 * Vertical resize handle for the editor sidebar.
 *
 * Uses pointer capture so the drag continues even when the pointer leaves
 * the handle. The parent owns the width state and the resize math; this
 * component only reports `onResizeStart` / `onResize(clientX)`.
 *
 * @example
 * ```tsx
 * <SidebarResizer
 *   visible={sidebarOpen}
 *   animating={sidebarAnimating}
 *   onResizeStart={handleSidebarResizeStart}
 *   onResize={handleSidebarResize}
 * />
 * ```
 *
 * @param props - {@link SidebarResizerProps}
 * @returns The rendered separator element.
 */
export const SidebarResizer = ({
  visible,
  animating,
  onResizeStart,
  onResize,
}: SidebarResizerProps): React.ReactElement => {
  const [active, setActive] = React.useState(false);

  const handlePointerDown = React.useCallback((e: React.PointerEvent<HTMLDivElement>): void => {
    setActive(true);
    onResizeStart();
    (e.target as HTMLDivElement).setPointerCapture(e.pointerId);
  }, [onResizeStart]);

  const handlePointerMove = React.useCallback((e: React.PointerEvent<HTMLDivElement>): void => {
    if (!active) return;
    onResize(e.clientX);
  }, [active, onResize]);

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
        'shrink-0 cursor-col-resize bg-border transition-colors',
        active ? 'bg-primary' : 'hover:bg-primary/60',
      )}
      style={{
        width: visible ? `${RESIZER_WIDTH}px` : '0px',
        transition: animating ? `width ${SIDEBAR_TRANSITION_MS}ms ease` : 'none',
        opacity: visible ? 1 : 0,
        pointerEvents: visible ? 'auto' : 'none',
      }}
    />
  );
};