import * as React from 'react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { ButtonGroup } from '@/components/ui/button-group';
import { Slider } from '@/components/ui/slider';
import { Settings2, MoveHorizontalIcon, ExpandIcon } from 'lucide-react';

/**
 * 줌 모드 — 화면 맞춤, 너비 맞춤, 사용자 지정.
 * @readonly
 */
export type ZoomMode = 'auto' | 'width' | 'custom';

/** 줌 슬라이더 최소값 (%). */
export const ZOOM_SLIDER_MIN = 10;
/** 줌 슬라이더 최대값 (%). */
export const ZOOM_SLIDER_MAX = 150;
/** 줌 슬라이더 스텝 (%). 슬라이더 드래그와 슬라이더 위 휠에 사용. */
export const ZOOM_SLIDER_STEP = 2;
/** Ctrl+휠 줌 스텝 (%). 캔버스 위에서 빠른 줌을 위해 슬라이더보다 큰 값. */
export const ZOOM_WHEEL_STEP = 6;

type ZoomBarProps = {
  /** 현재 줌 모드. */
  zoomMode: ZoomMode;
  /** 줌 모드 변경 콜백. */
  onZoomModeChange: (mode: ZoomMode) => void;
  /** 사용자 지정 줌 값 (%). `zoomMode === 'custom'`일 때만 의미 있음. */
  customZoom: number;
  /** `customZoom` 값 변경 콜백. */
  onCustomZoomChange: (zoom: number) => void;
  /** 화면에 표시할 줌 퍼센트 (자동/너비 맞춤 시 계산값). */
  displayZoomPercent: number;
  /** 자동 맞춤 비율 (scale). `zoomMode === 'auto'` 전환 시 `customZoom` 초기값으로 사용. */
  autoFitScale: number;
  /** 너비 맞춤 비율 (scale). `zoomMode === 'width'` 전환 시 `customZoom` 초기값으로 사용. */
  widthFitScale: number;
  /** 추가 CSS 클래스. */
  className?: string;
};

/**
 * 레이아웃 편집기 우측 하단에 배치되는 줌 컨트롤 바.
 *
 * 화면 맞춤 / 너비 맞춤 / 100% 버튼과 슬라이더로 줌을 조정한다.
 * 모드 전환 시 해당 모드의 줌 퍼센트를 `customZoom`에 반영하여
 * 슬라이더와 퍼센트 표시가 즉시 갱신되도록 한다.
 *
 * @param props - {@link ZoomBarProps}
 * @returns 줌 바 JSX
 *
 * @example
 * ```tsx
 * <ZoomBar
 *   zoomMode={zoomMode}
 *   onZoomModeChange={setZoomMode}
 *   customZoom={customZoom}
 *   onCustomZoomChange={setCustomZoom}
 *   displayZoomPercent={displayZoomPercent}
 *   autoFitScale={autoFitScale}
 *   widthFitScale={widthFitScale}
 * />
 * ```
 */
export function ZoomBar({
  zoomMode,
  onZoomModeChange,
  customZoom,
  onCustomZoomChange,
  displayZoomPercent,
  autoFitScale,
  widthFitScale,
  className,
}: ZoomBarProps): React.ReactElement {
  return (
    <div className={cn('absolute right-6 bottom-6 z-[100000] flex w-64 items-center justify-center gap-1.5 rounded-lg border bg-card pr-4 shadow-sm', className)}>
      <ButtonGroup className="border-0">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn('size-7', zoomMode === 'auto' && 'bg-primary/15 text-primary hover:bg-primary/20')}
          onClick={() => { onZoomModeChange('auto'); onCustomZoomChange(Math.round(autoFitScale * 100)); }}
          aria-label="화면 맞춤"
        >
          <ExpandIcon className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn('size-7', zoomMode === 'width' && 'bg-primary/15 text-primary hover:bg-primary/20')}
          onClick={() => { onZoomModeChange('width'); onCustomZoomChange(Math.round(widthFitScale * 100)); }}
          aria-label="너비 맞춤"
        >
          <MoveHorizontalIcon className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn('size-7', zoomMode === 'custom' && 'bg-primary/15 text-primary hover:bg-primary/20')}
          onClick={() => { onZoomModeChange('custom'); onCustomZoomChange(100); }}
          aria-label="100%"
        >
          <Settings2 className="size-3.5" />
        </Button>
      </ButtonGroup>
      <Slider
        value={[displayZoomPercent]}
        onValueChange={(value: number | readonly number[]) => {
          const v = Array.isArray(value) ? value[0] : value;
          if (v !== undefined) {
            onCustomZoomChange(v);
          }
          if (zoomMode !== 'custom') {
            onZoomModeChange('custom');
          }
        }}
        onWheel={(e: React.WheelEvent) => {
          e.preventDefault();
          const delta = e.deltaY > 0 ? -ZOOM_SLIDER_STEP : ZOOM_SLIDER_STEP;
          const next = Math.max(ZOOM_SLIDER_MIN, Math.min(ZOOM_SLIDER_MAX, customZoom + delta));
          if (next !== customZoom) {
            onCustomZoomChange(next);
            if (zoomMode !== 'custom') {
              onZoomModeChange('custom');
            }
          }
        }}
        min={ZOOM_SLIDER_MIN}
        max={ZOOM_SLIDER_MAX}
        step={ZOOM_SLIDER_STEP}
      />
      <span className="text-xs font-medium text-muted-foreground tabular-nums w-8 text-right">
        {displayZoomPercent}%
      </span>
    </div>
  );
}