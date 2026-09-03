import * as React from 'react';
import { ChevronRightIcon, ChevronLeftIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Width (px) of the resizer column — wide enough to house the toggle button.
 */
export const RESIZER_WIDTH = 24;

/**
 * Sidebar open/close animation duration (ms). Applied to the sidebar width
 * transition so it stays in sync.
 */
export const SIDEBAR_TRANSITION_MS = 200;

/**
 * Props for the {@link SidebarResizer} component.
 */
export type SidebarResizerProps = {
  /** Whether the sidebar is currently open. */
  open: boolean;
  /** Called once when a drag gesture starts (pointer down on the drag area). */
  onResizeStart: () => void;
  /** Called with the latest `clientX` while dragging. The parent computes the new width from it. */
  onResize: (clientX: number) => void;
  /** Called when the toggle button is clicked to open/close the sidebar. */
  onToggle: () => void;
};

/**
 * Vertical resizer column for the editor sidebar.
 *
 * A fixed-width column that contains:
 * - A thin drag strip on its left edge for resizing.
 * - A centered toggle button that opens/closes the sidebar.
 *
 * The resizer is always visible regardless of sidebar state so the user can
 * always reopen a closed sidebar.
 *
 * @example
 * ```tsx
 * <SidebarResizer
 *   open={sidebarOpen}
 *   onResizeStart={handleSidebarResizeStart}
 *   onResize={handleSidebarResize}
 *   onToggle={handleSidebarToggle}
 * />
 * ```
 *
 * @param props - {@link SidebarResizerProps}
 * @returns The rendered resizer element.
 */
export const SidebarResizer = ({
  open,
  onResizeStart,
  onResize,
  onToggle,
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
      className="flex shrink-0 flex-col items-center bg-background relative"
      style={{ width: RESIZER_WIDTH }}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        className={cn(
          'peer w-2 h-full shrink-0 cursor-col-resize transition-colors',
          active ? 'bg-primary' : 'bg-border hover:bg-primary/60',
        )}
      />
      <button
        type="button"
        onClick={onToggle}
        className={cn(
          'absolute top-1/2 -translate-y-1/2 w-4 h-24 border-3 rounded-sm cursor-pointer',
          'transition-all bg-accent hover:border-primary/60 peer-hover:opacity-0',
        )}
        aria-label={open ? '사이드바 접기' : '사이드바 펼치기'}
      />
    </div>
  );
};