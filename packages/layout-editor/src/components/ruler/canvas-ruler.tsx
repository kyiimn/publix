import * as React from 'react';
import { cn } from '@publix/ui';
import {
  RULER_THICKNESS_PX,
  selectRulerStepMm,
  type RulerAxis,
  type RulerSegment,
} from './ruler-geometry';

type CanvasRulerProps = {
  axis: RulerAxis;
  segments: ReadonlyArray<RulerSegment>;
  showGuides: boolean;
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
} as const;

type RulerColors = Record<keyof typeof RULER_COLOR_TOKENS, string>;

const GUIDE_MARKER_COLOR = '#06b6d4';
const GUIDE_LOCKED_COLOR = '#0891b2';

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

    // 2. 활성 면 세그먼트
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

      ctx.fillStyle = colors.activeBg;
      if (axis === 'x') {
        ctx.fillRect(seg.clipStartPx, 0, segLen, height);
      } else {
        ctx.fillRect(0, seg.clipStartPx, width, segLen);
      }

      const step = selectRulerStepMm(seg.pxPerMm);
      const firstTickMm = Math.floor(seg.startMm / step.minorMm) * step.minorMm;
      const lastTickMm = Math.ceil(seg.endMm / step.minorMm) * step.minorMm;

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
        const posPx = Math.round(seg.originPx + cleanMm * seg.pxPerMm) + 0.5;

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
      const firstMajorMm = Math.floor(seg.startMm / step.majorMm) * step.majorMm;
      for (let mm = firstMajorMm; mm <= lastTickMm + epsilon; mm += step.majorMm) {
        const cleanMm = Math.round(mm * 100) / 100;
        const posPx = seg.originPx + cleanMm * seg.pxPerMm;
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

    // 3. 경계선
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
  }, [axis, segments, showGuides, size]);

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
