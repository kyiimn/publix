'use client';

import * as React from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/**
 * Props for the {@link PaddingVisualizer} component.
 */
interface PaddingVisualizerProps {
  /** Top padding value */
  paddingTop: number;
  /** Bottom padding value */
  paddingBottom: number;
  /** Left padding value */
  paddingLeft: number;
  /** Right padding value */
  paddingRight: number;
  /** Total content height (used for aspect ratio) */
  height: number;
  /** Total content width (used for aspect ratio) */
  width: number;
  /** Called when any padding value changes */
  onChange: (padding: { paddingTop: number; paddingBottom: number; paddingLeft: number; paddingRight: number }) => void;
  /** Field errors keyed by padding field name */
  fieldErrors?: Record<string, string[]>;
}

/**
 * Visual padding editor that renders a proportional box diagram
 * with labeled padding values around it.
 *
 * The inner box dimensions are calculated proportionally from
 * `width` and `height` props. Padding areas are shown with
 * semi-transparent backgrounds and the values are editable inline.
 *
 * @example
 * ```tsx
 * <PaddingVisualizer
 *   paddingTop={form.paddingTop}
 *   paddingBottom={form.paddingBottom}
 *   paddingLeft={form.paddingLeft}
 *   paddingRight={form.paddingRight}
 *   height={form.height}
 *   width={form.width}
 *   onChange={({ paddingTop, paddingBottom, paddingLeft, paddingRight }) =>
 *     setForm((prev) => ({ ...prev, paddingTop, paddingBottom, paddingLeft, paddingRight }))
 *   }
 * />
 * ```
 */
export function PaddingVisualizer({
  paddingTop,
  paddingBottom,
  paddingLeft,
  paddingRight,
  height,
  width,
  onChange,
  fieldErrors,
}: PaddingVisualizerProps): React.ReactElement {
  const safeHeight = Math.max(1, height);
  const safeWidth = Math.max(1, width);

  /** Total vertical padding as a percentage of height */
  const topPct = safeHeight > 0 ? (paddingTop / safeHeight) * 100 : 0;
  const bottomPct = safeHeight > 0 ? (paddingBottom / safeHeight) * 100 : 0;
  const leftPct = safeWidth > 0 ? (paddingLeft / safeWidth) * 100 : 0;
  const rightPct = safeWidth > 0 ? (paddingRight / safeWidth) * 100 : 0;

  /** Content area dimensions after padding */
  const contentHeightPct = Math.max(0, 100 - topPct - bottomPct);
  const contentWidthPct = Math.max(0, 100 - leftPct - rightPct);

  /**
   * Creates a change handler for a specific padding field.
   * @param field - The padding field name to update
   * @returns A change event handler
   */
  const handlePaddingChange = React.useCallback(
    (field: 'paddingTop' | 'paddingBottom' | 'paddingLeft' | 'paddingRight') =>
      (e: React.ChangeEvent<HTMLInputElement>) => {
        onChange({
          paddingTop,
          paddingBottom,
          paddingLeft,
          paddingRight,
          [field]: Number(e.target.value),
        });
      },
    [paddingTop, paddingBottom, paddingLeft, paddingRight, onChange],
  );

  return (
    <div className="flex flex-col items-center gap-3">
      {/* Top padding input */}
      <div className="flex flex-col items-center gap-1">
        <Label htmlFor="paddingTop" className="text-xs text-muted-foreground">상</Label>
        <Input
          id="paddingTop"
          type="number"
          min={0}
          value={paddingTop}
          onChange={handlePaddingChange('paddingTop')}
          placeholder="0"
          className="h-7 w-16 text-center text-xs"
        />
        {fieldErrors?.paddingTop && (
          <p className="text-xs text-destructive">{fieldErrors.paddingTop.join(', ')}</p>
        )}
      </div>

      {/* Middle row: left padding + box + right padding */}
      <div className="flex items-center gap-2">
        <div className="flex flex-col items-center gap-1">
          <Label htmlFor="paddingLeft" className="text-xs text-muted-foreground">왼</Label>
          <Input
            id="paddingLeft"
            type="number"
            min={0}
            value={paddingLeft}
            onChange={handlePaddingChange('paddingLeft')}
            placeholder="0"
            className="h-7 w-16 text-center text-xs"
          />
          {fieldErrors?.paddingLeft && (
            <p className="text-xs text-destructive">{fieldErrors.paddingLeft.join(', ')}</p>
          )}
        </div>

        {/* Visual box diagram */}
        <div
          className="relative border border-border bg-muted/30"
          style={{ width: '180px', height: '120px' }}
        >
          {/* Top padding area */}
          <div
            className="absolute left-0 right-0 top-0 flex items-center justify-center bg-primary/10 border-b border-dashed border-primary/30"
            style={{ height: `${Math.min(topPct, 100)}%` }}
          >
            {topPct > 8 && (
              <span className="text-[10px] text-primary/70">{paddingTop}</span>
            )}
          </div>
          {/* Bottom padding area */}
          <div
            className="absolute bottom-0 left-0 right-0 flex items-center justify-center bg-primary/10 border-t border-dashed border-primary/30"
            style={{ height: `${Math.min(bottomPct, 100)}%` }}
          >
            {bottomPct > 8 && (
              <span className="text-[10px] text-primary/70">{paddingBottom}</span>
            )}
          </div>
          {/* Left padding area */}
          <div
            className="absolute left-0 flex items-center justify-center bg-primary/10 border-r border-dashed border-primary/30"
            style={{ width: `${Math.min(leftPct, 100)}%`, top: `${Math.min(topPct, 100)}%`, bottom: `${Math.min(bottomPct, 100)}%` }}
          >
            {leftPct > 12 && (
              <span className="text-[10px] text-primary/70">{paddingLeft}</span>
            )}
          </div>
          {/* Right padding area */}
          <div
            className="absolute right-0 flex items-center justify-center bg-primary/10 border-l border-dashed border-primary/30"
            style={{ width: `${Math.min(rightPct, 100)}%`, top: `${Math.min(topPct, 100)}%`, bottom: `${Math.min(bottomPct, 100)}%` }}
          >
            {rightPct > 12 && (
              <span className="text-[10px] text-primary/70">{paddingRight}</span>
            )}
          </div>
          {/* Content area */}
          <div
            className="absolute flex items-center justify-center bg-background border border-dashed border-muted-foreground/30 rounded-sm"
            style={{
              top: `${Math.min(topPct, 100)}%`,
              left: `${Math.min(leftPct, 100)}%`,
              width: `${contentWidthPct}%`,
              height: `${contentHeightPct}%`,
            }}
          >
            {contentHeightPct > 15 && contentWidthPct > 20 && (
              <span className="text-[10px] text-muted-foreground">
                {safeWidth}×{safeHeight}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-col items-center gap-1">
          <Label htmlFor="paddingRight" className="text-xs text-muted-foreground">오른</Label>
          <Input
            id="paddingRight"
            type="number"
            min={0}
            value={paddingRight}
            onChange={handlePaddingChange('paddingRight')}
            placeholder="0"
            className="h-7 w-16 text-center text-xs"
          />
          {fieldErrors?.paddingRight && (
            <p className="text-xs text-destructive">{fieldErrors.paddingRight.join(', ')}</p>
          )}
        </div>
      </div>

      {/* Bottom padding input */}
      <div className="flex flex-col items-center gap-1">
        <Label htmlFor="paddingBottom" className="text-xs text-muted-foreground">하</Label>
        <Input
          id="paddingBottom"
          type="number"
          min={0}
          value={paddingBottom}
          onChange={handlePaddingChange('paddingBottom')}
          placeholder="0"
          className="h-7 w-16 text-center text-xs"
        />
        {fieldErrors?.paddingBottom && (
          <p className="text-xs text-destructive">{fieldErrors.paddingBottom.join(', ')}</p>
        )}
      </div>
    </div>
  );
}