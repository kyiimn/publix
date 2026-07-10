'use client';

import * as React from 'react';
import type { AdPosition } from '@paper-gen/dto';

/**
 * Props for the {@link AdPositionVisualizer} component.
 */
interface AdPositionVisualizerProps {
  /** Currently selected ad position */
  position: AdPosition;
}

/** Fixed surface aspect ratio (3:4 width:height). */
const SURFACE_ASPECT = 3 / 4;

/** Maximum visual surface dimensions in px. */
const MAX_W = 180;
const MAX_H = 240;

/** Position layout definitions — percentages relative to the surface box. */
const POSITION_LAYOUT: Record<AdPosition, { left: number; top: number; width: number; height: number }> = {
  LEFT_BOTTOM: { left: 0, top: 50, width: 48, height: 50 },
  RIGHT_BOTTOM: { left: 52, top: 50, width: 48, height: 50 },
  BOTTOM: { left: 0, top: 60, width: 100, height: 40 },
};

/** Korean labels for each ad position value. */
const adPositionLabel: Record<AdPosition, string> = {
  LEFT_BOTTOM: '좌하',
  RIGHT_BOTTOM: '우하',
  BOTTOM: '하단',
};

/**
 * Renders a 3:4 surface preview showing the selected ad position.
 *
 * @example
 * ```tsx
 * <AdPositionVisualizer position={form.position} />
 * ```
 */
export function AdPositionVisualizer({
  position,
}: AdPositionVisualizerProps): React.ReactElement {
  const aspect = SURFACE_ASPECT;
  let boxW: number;
  let boxH: number;
  if (aspect > MAX_W / MAX_H) {
    boxW = MAX_W;
    boxH = Math.round(MAX_W / aspect);
  } else {
    boxW = Math.round(MAX_H * aspect);
    boxH = MAX_H;
  }

  const layout = POSITION_LAYOUT[position];

  return (
    <div className="flex flex-col items-center gap-2">
      <span className="text-xs font-medium text-muted-foreground">지면 미리보기</span>
      <div
        className="relative shrink-0 border-2 border-foreground/40 bg-muted/60"
        style={{ width: `${boxW}px`, height: `${boxH}px` }}
      >
        <span className="absolute inset-0 flex items-center justify-center text-[10px] text-muted-foreground/40 select-none pointer-events-none">
          지면
        </span>
        <div
          className="absolute border-2 border-primary bg-primary/25 transition-colors duration-200"
          style={{
            left: `${layout.left}%`,
            top: `${layout.top}%`,
            width: `${layout.width}%`,
            height: `${layout.height}%`,
          }}
        >
          <span className="absolute inset-0 flex items-center justify-center text-[9px] leading-tight font-semibold select-none pointer-events-none text-center px-0.5 text-primary">
            {adPositionLabel[position]}
          </span>
        </div>
      </div>
    </div>
  );
}