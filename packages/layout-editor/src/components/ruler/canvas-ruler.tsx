import * as React from 'react';
import { cn } from '@publix/ui';
import {
  RULER_THICKNESS_PX,
  selectRulerStepMm,
  type RulerAxis,
  type RulerSegment,
} from './ruler-geometry';
import { computeRulerExtentRegions, type RulerExtent } from './ruler-frame-extents';

type CanvasRulerProps = {
  axis: RulerAxis;
  segments: ReadonlyArray<RulerSegment>;
  showGuides: boolean;
  /** 선택·포커스 프레임의 시작·끝점 (눈금자 로컬 px) */
  frameExtents?: ReadonlyArray<RulerExtent>;
  pointerTrackRef?: React.RefObject<HTMLElement | null>;
  onPointerDown?: (axis: RulerAxis, event: React.PointerEvent<HTMLCanvasElement>) => void;
  onContextMenu?: (axis: RulerAxis, event: React.MouseEvent<HTMLCanvasElement>) => void;
  className?: string;
};

/** 눈금자 색상 역할별 테마 토큰 (`packages/ui/src/theme.css`). */
const RULER_COLOR_TOKENS = {
  inactiveBg: '--background',
  activeBg: '--popover',
  border: '--input',
  tick: '--muted-foreground',
  label: '--foreground',
  frameExtent: '--primary',
} as const;

type RulerColors = Record<keyof typeof RULER_COLOR_TOKENS, string>;

const GUIDE_MARKER_COLOR = '#06b6d4';
const GUIDE_LOCKED_COLOR = '#0891b2';
const FRAME_EXTENT_BAND_ALPHA = 0.25;
const FRAME_EXTENT_EDGE_PX = 2;

/** 2D 캔버스는 `var()`를 해석하지 못하므로 그리는 시점에 토큰의 계산값을 읽는다. */
const readRulerColors = (el: HTMLElement): RulerColors => {
  const style = getComputedStyle(el);
  const read = (token: string): string => style.getPropertyValue(token).trim();
  return {
    inactiveBg: read(RULER_COLOR_TOKENS.inactiveBg),
    activeBg: read(RULER_COLOR_TOKENS.activeBg),
    border: read(RULER_COLOR_TOKENS.border),
    tick: read(RULER_COLOR_TOKENS.tick),
    label: read(RULER_COLOR_TOKENS.label),
    frameExtent: read(RULER_COLOR_TOKENS.frameExtent),
  };
};

/**
 * 배율 적응형 mm 눈금자 캔버스 컴포넌트 (`axis: 'x' | 'y'`).
 *
 * `window.devicePixelRatio` 스케일링을 적용해 고DPI 환경에서도 1px 눈금을 선명하게 그린다.
 */
export const CanvasRuler: React.FC<CanvasRulerProps> = ({
  axis,
  segments,
  showGuides,
  frameExtents,
  pointerTrackRef,
  onPointerDown,
  onContextMenu,
  className,
}) => {
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const pointerIndicatorRef = React.useRef<HTMLDivElement | null>(null);
  const [size, setSize] = React.useState<{ width: number; height: number }>({ width: 0, height: 0 });

  React.useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;

    const updateSize = (): void => {
      const rect = el.getBoundingClientRect();
      setSize((prev) =>
        Math.abs(prev.width - rect.width) < 0.5 && Math.abs(prev.height - rect.height) < 0.5
          ? prev
          : { width: rect.width, height: rect.height },
      );
    };

    updateSize();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { width, height } = size;
    if (width <= 0 || height <= 0) return;

    const dpr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1;
    const pixelW = Math.round(width * dpr);
    const pixelH = Math.round(height * dpr);
    if (canvas.width !== pixelW) canvas.width = pixelW;
    if (canvas.height !== pixelH) canvas.height = pixelH;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const colors = readRulerColors(canvas);

    ctx.save();
    ctx.scale(dpr, dpr);

    // 1. 비활성 배경
    ctx.fillStyle = colors.inactiveBg;
    ctx.fillRect(0, 0, width, height);

    /** `[startPx, endPx]` 구간을 `originPx`를 0mm로 하는 눈금으로 칠한다. */
    const drawScale = (originPx: number, pxPerMm: number, startPx: number, endPx: number): void => {
      const length = endPx - startPx;
      if (length <= 0) return;
      const startMm = (startPx - originPx) / pxPerMm;
      const endMm = (endPx - originPx) / pxPerMm;

      ctx.save();
      ctx.beginPath();
      if (axis === 'x') {
        ctx.rect(startPx, 0, length, height);
      } else {
        ctx.rect(0, startPx, width, length);
      }
      ctx.clip();

      ctx.fillStyle = colors.activeBg;
      if (axis === 'x') {
        ctx.fillRect(startPx, 0, length, height);
      } else {
        ctx.fillRect(0, startPx, width, length);
      }

      const step = selectRulerStepMm(pxPerMm);
      const firstTickMm = Math.floor(startMm / step.minorMm) * step.minorMm;
      const lastTickMm = Math.ceil(endMm / step.minorMm) * step.minorMm;

      ctx.strokeStyle = colors.tick;
      ctx.fillStyle = colors.label;
      ctx.lineWidth = 1;
      ctx.font = '9px ui-sans-serif, system-ui, sans-serif';
      ctx.textBaseline = 'top';

      const epsilon = 1e-4;
      const isMultiple = (val: number, base: number): boolean => {
        const ratio = val / base;
        return Math.abs(ratio - Math.round(ratio)) < epsilon;
      };

      ctx.beginPath();
      for (let mm = firstTickMm; mm <= lastTickMm + epsilon; mm += step.minorMm) {
        const cleanMm = Math.round(mm * 100) / 100;
        const posPx = Math.round(originPx + cleanMm * pxPerMm) + 0.5;

        const isMajor = isMultiple(cleanMm, step.majorMm);
        const isMedium = !isMajor && isMultiple(cleanMm, step.mediumMm);
        const tickLen = isMajor ? 10 : isMedium ? 6 : 3.5;

        if (axis === 'x') {
          ctx.moveTo(posPx, height);
          ctx.lineTo(posPx, height - tickLen);
        } else {
          ctx.moveTo(width, posPx);
          ctx.lineTo(width - tickLen, posPx);
        }
      }
      ctx.stroke();

      // 메이저 눈금 숫자 라벨
      const firstMajorMm = Math.floor(startMm / step.majorMm) * step.majorMm;
      for (let mm = firstMajorMm; mm <= lastTickMm + epsilon; mm += step.majorMm) {
        const cleanMm = Math.round(mm * 100) / 100;
        const posPx = originPx + cleanMm * pxPerMm;
        const label = String(cleanMm);
        if (axis === 'x') {
          ctx.fillText(label, posPx + 2, 2);
        } else {
          ctx.save();
          ctx.translate(2, posPx + 2);
          ctx.rotate(-Math.PI / 2);
          ctx.textAlign = 'right';
          ctx.fillText(label, 0, 0);
          ctx.restore();
        }
      }
      ctx.restore();
    };

    // 2. 활성 면 세그먼트 (면 좌표)
    for (const seg of segments) {
      drawScale(seg.originPx, seg.pxPerMm, seg.clipStartPx, seg.clipEndPx);
    }

    // 3. 선택·포커스 프레임 구간: 프레임 시작점을 0으로 하는 눈금 + 띠 + 시작·끝점
    if (frameExtents !== undefined && frameExtents.length > 0) {
      const trackLength = axis === 'x' ? width : height;
      for (const region of computeRulerExtentRegions(frameExtents)) {
        const scaleSegment = segments.find(
          (seg) => region.startPx < seg.clipEndPx && region.endPx > seg.clipStartPx,
        ) ?? segments[0];
        if (scaleSegment === undefined) break;
        drawScale(
          region.originPx,
          scaleSegment.pxPerMm,
          Math.max(0, region.startPx),
          Math.min(trackLength, region.endPx),
        );
      }

      const addSpan = (startPx: number, lengthPx: number): void => {
        if (axis === 'x') ctx.rect(startPx, 0, lengthPx, height);
        else ctx.rect(0, startPx, width, lengthPx);
      };
      ctx.fillStyle = colors.frameExtent;

      // 겹치는 구간이 진해지지 않도록 한 경로로 모아 한 번만 칠한다.
      ctx.globalAlpha = FRAME_EXTENT_BAND_ALPHA;
      ctx.beginPath();
      for (const { startPx, endPx } of frameExtents) addSpan(startPx, endPx - startPx);
      ctx.fill();

      ctx.globalAlpha = 1;
      ctx.beginPath();
      for (const { startPx, endPx } of frameExtents) {
        addSpan(Math.round(startPx), FRAME_EXTENT_EDGE_PX);
        addSpan(Math.round(endPx) - FRAME_EXTENT_EDGE_PX, FRAME_EXTENT_EDGE_PX);
      }
      ctx.fill();
    }

    // 4. 가이드선 마커 + 세그먼트 경계선 (프레임 눈금에 가려지지 않게 나중에 그린다)
    for (const seg of segments) {
      const segLen = seg.clipEndPx - seg.clipStartPx;
      if (segLen <= 0) continue;

      ctx.save();
      ctx.beginPath();
      if (axis === 'x') {
        ctx.rect(seg.clipStartPx, 0, segLen, height);
      } else {
        ctx.rect(0, seg.clipStartPx, width, segLen);
      }
      ctx.clip();

      // 사용자 가이드선 마커 (작은 삼각형)
      if (showGuides && seg.guides.length > 0) {
        for (const guide of seg.guides) {
          const posPx = seg.originPx + guide.offsetMm * seg.pxPerMm;
          ctx.fillStyle = guide.locked ? GUIDE_LOCKED_COLOR : GUIDE_MARKER_COLOR;
          ctx.beginPath();
          if (axis === 'x') {
            ctx.moveTo(posPx - 4, height - 1);
            ctx.lineTo(posPx + 4, height - 1);
            ctx.lineTo(posPx, height - 7);
          } else {
            ctx.moveTo(width - 1, posPx - 4);
            ctx.lineTo(width - 1, posPx + 4);
            ctx.lineTo(width - 7, posPx);
          }
          ctx.closePath();
          ctx.fill();
        }
      }

      ctx.restore();

      // 세그먼트 양쪽 끝 경계선
      const startBorderPx = Math.round(seg.clipStartPx) + 0.5;
      const endBorderPx = Math.round(seg.clipEndPx) - 0.5;
      ctx.strokeStyle = colors.border;
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (axis === 'x') {
        ctx.moveTo(startBorderPx, 0);
        ctx.lineTo(startBorderPx, height);
        ctx.moveTo(endBorderPx, 0);
        ctx.lineTo(endBorderPx, height);
      } else {
        ctx.moveTo(0, startBorderPx);
        ctx.lineTo(width, startBorderPx);
        ctx.moveTo(0, endBorderPx);
        ctx.lineTo(width, endBorderPx);
      }
      ctx.stroke();
    }

    // 5. 경계선
    ctx.strokeStyle = colors.border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (axis === 'x') {
      ctx.moveTo(0, height - 0.5);
      ctx.lineTo(width, height - 0.5);
    } else {
      ctx.moveTo(width - 0.5, 0);
      ctx.lineTo(width - 0.5, height);
    }
    ctx.stroke();

    ctx.restore();
  }, [axis, segments, showGuides, frameExtents, size]);

  React.useEffect(() => {
    const trackEl = pointerTrackRef?.current;
    if (!trackEl) return;

    const hideIndicator = (): void => {
      const ind = pointerIndicatorRef.current;
      if (ind) ind.style.display = 'none';
    };

    const onPointerMove = (event: PointerEvent): void => {
      const canvas = canvasRef.current;
      const ind = pointerIndicatorRef.current;
      if (!canvas || !ind) return;
      const rect = canvas.getBoundingClientRect();
      const pos = axis === 'x' ? event.clientX - rect.left : event.clientY - rect.top;
      const limit = axis === 'x' ? rect.width : rect.height;
      if (pos < 0 || pos > limit) {
        ind.style.display = 'none';
        return;
      }
      ind.style.display = 'block';
      if (axis === 'x') {
        ind.style.transform = `translate3d(${pos}px, 0, 0)`;
      } else {
        ind.style.transform = `translate3d(0, ${pos}px, 0)`;
      }
    };

    trackEl.addEventListener('pointermove', onPointerMove, { passive: true });
    trackEl.addEventListener('pointerleave', hideIndicator, { passive: true });
    window.addEventListener('blur', hideIndicator);
    return () => {
      trackEl.removeEventListener('pointermove', onPointerMove);
      trackEl.removeEventListener('pointerleave', hideIndicator);
      window.removeEventListener('blur', hideIndicator);
      hideIndicator();
    };
  }, [axis, pointerTrackRef]);

  return (
    <div
      className="relative"
      style={
        axis === 'x'
          ? { height: RULER_THICKNESS_PX, width: '100%' }
          : { width: RULER_THICKNESS_PX, height: '100%' }
      }
    >
      <canvas
        ref={canvasRef}
        data-ruler-axis={axis}
        onPointerDown={(e) => onPointerDown?.(axis, e)}
        onContextMenu={(e) => onContextMenu?.(axis, e)}
        style={
          axis === 'x'
            ? { height: RULER_THICKNESS_PX, width: '100%' }
            : { width: RULER_THICKNESS_PX, height: '100%' }
        }
        className={cn(
          'block select-none touch-none',
          axis === 'x' ? 'cursor-s-resize' : 'cursor-e-resize',
          className,
        )}
      />
      <div
        ref={pointerIndicatorRef}
        data-ruler-pointer={axis}
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute top-0 left-0 bg-info/80',
          axis === 'x' ? 'h-full w-px' : 'h-px w-full',
        )}
        style={{ display: 'none' }}
      />
    </div>
  );
};
