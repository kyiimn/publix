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
  /** Total height (outer box) */
  height: number;
  /** Total width (outer box) */
  width: number;
  /** Called when any padding value changes */
  onChange: (padding: { paddingTop: number; paddingBottom: number; paddingLeft: number; paddingRight: number }) => void;
  /** Field errors keyed by padding field name */
  fieldErrors?: Record<string, string[]>;
}

/**
 * Visual padding editor that renders a proportional box diagram
 * with padding areas stacked inside the outer box.
 *
 * The outer box aspect ratio matches `width:height`.
 * Padding areas are always visible as colored layers inside the box.
 * Content area fills the remaining space in the center.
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

  // Compute outer box dimensions preserving width:height aspect ratio
  // Max bounding box: 220×160
  const aspect = safeWidth / safeHeight;
  const maxW = 220;
  const maxH = 160;
  let boxW: number;
  let boxH: number;
  if (aspect > maxW / maxH) {
    boxW = maxW;
    boxH = Math.round(maxW / aspect);
  } else {
    boxW = Math.round(maxH * aspect);
    boxH = maxH;
  }

  // Each padding as percentage of its respective axis
  // These are the visual proportions inside the outer box
  const topFrac = safeHeight > 0 ? paddingTop / safeHeight : 0;
  const bottomFrac = safeHeight > 0 ? paddingBottom / safeHeight : 0;
  const leftFrac = safeWidth > 0 ? paddingLeft / safeWidth : 0;
  const rightFrac = safeWidth > 0 ? paddingRight / safeWidth : 0;

  // Clamp so total never exceeds 1 on each axis
  const topPct = Math.min(topFrac, 1) * 100;
  const bottomPct = Math.min(bottomFrac, Math.max(0, 1 - topFrac)) * 100;
  const leftPct = Math.min(leftFrac, 1) * 100;
  const rightPct = Math.min(rightFrac, Math.max(0, 1 - leftFrac)) * 100;

  const contentTopPct = topPct;
  const contentLeftPct = leftPct;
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
        <Label htmlFor="paddingTop" className="text-xs text-muted-foreground">상단</Label>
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

      {/* Middle row: left input + box + right input */}
      <div className="flex items-center gap-2">
        <div className="flex flex-col items-center gap-1">
          <Label htmlFor="paddingLeft" className="text-xs text-muted-foreground">좌측</Label>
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

        {/* Outer box: always full size, padding layers stacked inside */}
        <div
          className="relative shrink-0 border border-foreground/30"
          style={{ width: `${boxW}px`, height: `${boxH}px` }}
        >
          {/* Top padding layer */}
          <div
            className="absolute left-0 right-0 top-0 bg-primary/20"
            style={{ height: `${topPct}%` }}
          />
          {/* Bottom padding layer */}
          <div
            className="absolute bottom-0 left-0 right-0 bg-primary/20"
            style={{ height: `${bottomPct}%` }}
          />
          {/* Left padding layer */}
          <div
            className="absolute left-0 bg-primary/20"
            style={{
              width: `${leftPct}%`,
              top: `${topPct}%`,
              height: `${contentHeightPct}%`,
            }}
          />
          {/* Right padding layer */}
          <div
            className="absolute right-0 bg-primary/20"
            style={{
              width: `${rightPct}%`,
              top: `${topPct}%`,
              height: `${contentHeightPct}%`,
            }}
          />
          {/* Content area */}
          <div
            className="absolute bg-muted"
            style={{
              top: `${contentTopPct}%`,
              left: `${contentLeftPct}%`,
              width: `${contentWidthPct}%`,
              height: `${contentHeightPct}%`,
            }}
          >
            {contentWidthPct > 15 && contentHeightPct > 15 && (
              <span className="absolute inset-0 flex items-center justify-center text-[10px] leading-none text-muted-foreground select-none">
                {Math.max(0, safeWidth - paddingLeft - paddingRight)}×{Math.max(0, safeHeight - paddingTop - paddingBottom)}mm
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-col items-center gap-1">
          <Label htmlFor="paddingRight" className="text-xs text-muted-foreground">우측</Label>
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
        <Label htmlFor="paddingBottom" className="text-xs text-muted-foreground">하단</Label>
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