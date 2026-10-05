import * as React from 'react';
import { cn } from '../../lib/utils';

/**
 * Props for the {@link SplitPaneBar}.
 */
export type SplitPaneBarProps = {
  /** Called with the latest `clientX` while dragging. The parent computes the new split ratio from it. */
  onResize: (clientX: number) => void;
  /** Additional className for the drag strip */
  className?: string;
};

/**
 * Horizontal-layout split bar between a left pane and a right pane.
 *
 * A thin vertical drag strip with pointer capture. Drag moves the strip;
 * the parent converts `clientX` into a left-pane width (or ratio).
 *
 * @example
 * ```tsx
 * <SplitPaneBar onResize={(clientX) => setLeftWidth(clientX - containerLeft)} />
 * ```
 *
 * @param props - {@link SplitPaneBarProps}
 * @returns The rendered resizer element.
 */
export const SplitPaneBar = ({
  onResize,
  className,
}: SplitPaneBarProps): React.ReactElement => {
  const [active, setActive] = React.useState(false);

  const handlePointerDown = React.useCallback((e: React.PointerEvent<HTMLDivElement>): void => {
    setActive(true);
    (e.target as HTMLDivElement).setPointerCapture(e.pointerId);
  }, []);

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
        'w-1.5 shrink-0 cursor-col-resize self-stretch transition-colors',
        active ? 'bg-primary' : 'bg-border hover:bg-primary/60',
        className,
      )}
    />
  );
};