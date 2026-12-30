import {
  LineCapStyle,
  pushGraphicsState,
  popGraphicsState,
  translate,
  rotateDegrees,
  scale,
  setLineWidth,
  setDashPattern,
  setLineCap,
  setStrokingColor,
  setFillingColor,
  stroke,
  moveTo,
  lineTo,
  clipEvenOdd,
  endPath,
  PDFOperator,
  PDFOperatorNames,
} from 'pdf-lib';
import type { PDFPage } from 'pdf-lib';
import {
  MM_TO_PT,
  toPdfTargetColor,
  emitFillColorOps,
  emitStrokeColorOps,
  isResolvedOverprint,
  getResolvedOverprintMode,
  type PdfColorTargetSpace,
} from './pdf-units.js';
import type { ResolvedPdfColor, PdfColorSpaceRegistry, PdfSpotProfile } from './spot-color-space.js';
import {
  buildRoundedRectPdfPathOps,
  buildRoundedRectEdgePathOps,
  swapTopBottomRadii,
  cornerRadiiMmToPt,
  type PdfCornerRadiiPt,
  type CornerRadiiMm,
} from './rounded-rect-path.js';
import { buildEllipsePdfPathOps } from './ellipse-path.js';
import { buildOpacityGraphicsStateOperator } from './opacity-gs.js';
import { buildOverprintGraphicsStateOperator } from './overprint-gs.js';

/**
 * 테두리 두께(mm). 상/하/좌/우 각각 지정 가능.
 */
export type BorderWidth = {
  top: number;
  bottom: number;
  left: number;
  right: number;
};

/**
 * 테두리 스타일.
 * - `'solid'`: 실선
 * - `'dashed'`: 파선
 * - `'dotted'`: 점선
 */
export type BorderStyle = 'solid' | 'dashed' | 'dotted';

/**
 * CMYK 색상 (0~255).
 */
export type CMYKColor = {
  c: number;
  m: number;
  y: number;
  k: number;
};

/**
 * 테두리 그리기 설정.
 */
export type DrawBorderConfig = {
  color: CMYKColor;
  /** Target OutputIntent colour space (default 'CMYK'). */
  targetColorSpace?: PdfColorTargetSpace;
  /** Explicit legacy unprofiled Gray/RGB fallback opt-in (non-PDF/X callers only). */
  allowUnprofiledFallback?: boolean;
  /**
   * 프레임 위치·크기 (mm 단위, `PrintPostDataRect`와 동일).
   * `rotation`이 지정되면 `x`/`y`는 변환 적용 원점(T·로컬 (0,0))이고
   * `width`/`height`는 로컬 크기다 (docs/ENGINE.md § 13.3).
   */
  rect: { x: number; y: number; width: number; height: number };
  /** 유효 누적 회전 각도 (도, `[-180, 180)`). `undefined` = 회전 없음. */
  rotation?: number;
  style: BorderStyle;
  width: BorderWidth;
  /**
   * 프레임 모서리 둥글기 (mm, 클램핑된 유효 값).
   * 생략되거나 4모서리가 모두 `0`이면 기존 4직선 스트로크 경로(byte-identical)를
   * 사용하고, 하나라도 `> 0`이면 둥근 사각형 스트로크/링 채움 경로를 사용한다.
   */
  borderRadius?: CornerRadiiMm;
  /**
   * 프레임 외곽 경계 형태. `'ellipse'`면 **균일 두께 단일 스트로크** 타원 테두리를
   * 그린다 — 4면 두께 중 최댓값을 두께로 사용하며, 면별 개별 두께·변별 점선은
   * 미지원(닫힌 곡선에 기하적으로 성립하지 않음). `borderRadius`보다 우선한다.
   */
  shape?: 'ellipse';
  /** 객체 불투명도 (0~1). 생략 또는 1이면 불투명 */
  opacity?: number;
  /** 해소된 별색/프로세스 색상 (원시 오퍼레이터 경로). */
  resolvedColor?: ResolvedPdfColor;
  /** 별색/DeviceN 색상 공간 등록을 위한 페이지 로컬 레지스트리. */
  colorRegistry?: PdfColorSpaceRegistry;
  /** 대상 PDF/X 프로파일. `'pdfx1a'` 지정 시 `opacity < 1` 투명도 출력을 거부한다. */
  profile?: PdfSpotProfile;
};

/**
 * PDF 페이지에 프레임 테두리를 그린다.
 *
 * `rect`는 mm 단위의 프레임 위치/크기(`PrintPostDataRect`와 동일)이며,
 * `width`는 mm 단위의 테두리 두께다. 내부에서 각 단위를 pt로 변환한다.
 *
 * 테두리는 상/하/좌/우 4개의 선분으로 그려지며, `LineCapStyle.Butt`를
 * 사용한다. `style`이 `'dashed'` 또는 `'dotted'`면 `dashArray`를 설정한다.
 *
 * `borderRadius`가 하나라도 `> 0`이면:
 * - 4변 두께가 동일한 경우(`t = tTop = tRight = tBottom = tLeft > 0`):
 *   외곽 박스에서 `t/2`만큼 안쪽으로 들어간 중심선 둥근 사각형(반경 `max(0, r − t/2)`)을
 *   `setLineWidth(t)` + dash 패턴으로 스트로크한다.
 * - 변마다 두께가 다른 경우: 외곽 둥근 사각형과 내측 둥근 사각형(각 변 두께만큼
 *   인셋, 반경 `max(0, r − min(인접 두께))`) 사이의 링을 even-odd fill(`f*`)로 채운다.
 *
 * `resolvedColor`가 별색·`paper`·오버프린트·반투명이면 pdf-lib `drawLine`/`drawRectangle`
 * 대신 원시 오퍼레이터(`q → gs → 색 → 경로 → f* / S → Q`)로 그린다.
 *
 * @param page - 테두리를 그릴 PDF 페이지 (`pdf-lib` `PDFPage`)
 * @param config - {@link DrawBorderConfig}
 * @returns {void}
 *
 * @example
 * ```ts
 * drawBorder(page, {
 *   color: { c: 0, m: 0, y: 0, k: 255 },
 *   rect: { x: 100, y: 200, width: 300, height: 150 },
 *   style: 'solid',
 *   width: { top: 1, bottom: 1, left: 1, right: 1 },
 * });
 * ```
 */
export const drawBorder = (
  page: PDFPage,
  config: DrawBorderConfig,
): void => {
  const { height: pdfHeightPt } = page.getSize();

  const baseW = config.rect.width * MM_TO_PT;
  const baseH = config.rect.height * MM_TO_PT;
  const baseX = config.rect.x * MM_TO_PT;
  const baseY = pdfHeightPt - (config.rect.y * MM_TO_PT) - baseH;

  const tTop = config.width.top * MM_TO_PT;
  const tBottom = config.width.bottom * MM_TO_PT;
  const tLeft = config.width.left * MM_TO_PT;
  const tRight = config.width.right * MM_TO_PT;

  const getDash = (thick: number): number[] => {
    if (config.style === 'dashed') return [thick * 3, thick * 1.5];
    if (config.style === 'dotted') return [thick, thick];
    return [];
  };

  const rotationDeg = config.rotation;
  const rotated = rotationDeg !== undefined && Number.isFinite(rotationDeg) && Math.abs(rotationDeg) >= 1e-9;

  const radiiPt: PdfCornerRadiiPt = cornerRadiiMmToPt(config.borderRadius);
  const hasRadius =
    radiiPt.tl > 0 || radiiPt.tr > 0 || radiiPt.br > 0 || radiiPt.bl > 0;

  // 기존 경로(byte-identical)는 순수 CMYK + 오버프린트 없음 + 불투명일 때만.
  const isLegacy =
    (config.resolvedColor === undefined
      || (config.resolvedColor.kind === 'cmyk'
        && config.resolvedColor.overprint === undefined
        && config.resolvedColor.overprintMode === undefined))
    && (config.opacity === undefined || (Number.isFinite(config.opacity) && config.opacity >= 1));

  if (!isLegacy) {
    const resolved: ResolvedPdfColor =
      config.resolvedColor ?? { kind: 'cmyk', cmyk: config.color };
    if (resolved.kind === 'none') return;

    const fillColorOps = emitFillColorOps(page, resolved, config.colorRegistry, {
      targetColorSpace: config.targetColorSpace,
      allowUnprofiledFallback: config.allowUnprofiledFallback,
    });
    const strokeColorOps = emitStrokeColorOps(page, resolved, config.colorRegistry, {
      targetColorSpace: config.targetColorSpace,
      allowUnprofiledFallback: config.allowUnprofiledFallback,
    });
    if (fillColorOps === null || strokeColorOps === null) return;

    const effectiveProfile = config.profile ?? config.colorRegistry?.profile;
    const gsOp = buildOverprintGraphicsStateOperator(page, {
      fillOpacity: config.opacity,
      strokeOpacity: config.opacity,
      fillOverprint: isResolvedOverprint(resolved),
      strokeOverprint: isResolvedOverprint(resolved),
      overprintMode: getResolvedOverprintMode(resolved),
      explicitKnockout: resolved.kind !== 'paper' && resolved.overprint === false,
      ...(effectiveProfile !== undefined && { profile: effectiveProfile }),
    });

    const transformOps: PDFOperator[] = rotated
      ? [
          translate(baseX, pdfHeightPt - config.rect.y * MM_TO_PT),
          rotateDegrees(-rotationDeg),
          scale(1, -1),
        ]
      : [];

    if (config.shape === 'ellipse') {
      const t = Math.max(tTop, tRight, tBottom, tLeft);
      if (t > 0) {
        const dash = getDash(t);
        const inset = t / 2;
        const pathW = baseW - t;
        const pathH = baseH - t;
        if (pathW > 0 && pathH > 0) {
          page.pushOperators(
            pushGraphicsState(),
            ...(gsOp !== null ? [gsOp] : []),
            ...strokeColorOps,
            ...transformOps,
            setLineWidth(t),
            ...(dash.length > 0 ? [setDashPattern(dash, 0)] : []),
            ...buildEllipsePdfPathOps(
              rotated ? inset : baseX + inset,
              rotated ? inset : baseY + inset,
              pathW,
              pathH,
            ),
            stroke(),
            popGraphicsState(),
          );
        }
      }
      return;
    }

    if (!hasRadius) {
      const edgeLines: Array<{
        sx: number;
        sy: number;
        ex: number;
        ey: number;
        thick: number;
      }> = rotated
        ? [
            { sx: 0, sy: tTop / 2, ex: baseW, ey: tTop / 2, thick: tTop },
            {
              sx: 0,
              sy: baseH - (tBottom / 2),
              ex: baseW,
              ey: baseH - (tBottom / 2),
              thick: tBottom,
            },
            { sx: tLeft / 2, sy: tTop, ex: tLeft / 2, ey: baseH - tBottom, thick: tLeft },
            {
              sx: baseW - (tRight / 2),
              sy: tTop,
              ex: baseW - (tRight / 2),
              ey: baseH - tBottom,
              thick: tRight,
            },
          ]
        : [
            {
              sx: baseX,
              sy: baseY + baseH - (tTop / 2),
              ex: baseX + baseW,
              ey: baseY + baseH - (tTop / 2),
              thick: tTop,
            },
            {
              sx: baseX,
              sy: baseY + (tBottom / 2),
              ex: baseX + baseW,
              ey: baseY + (tBottom / 2),
              thick: tBottom,
            },
            {
              sx: baseX + (tLeft / 2),
              sy: baseY + tBottom,
              ex: baseX + (tLeft / 2),
              ey: baseY + baseH - tTop,
              thick: tLeft,
            },
            {
              sx: baseX + baseW - (tRight / 2),
              sy: baseY + tBottom,
              ex: baseX + baseW - (tRight / 2),
              ey: baseY + baseH - tTop,
              thick: tRight,
            },
          ];

      if (edgeLines.some((e) => e.thick > 0)) {
        const ops: PDFOperator[] = [pushGraphicsState()];
        if (gsOp !== null) ops.push(gsOp);
        ops.push(...strokeColorOps, ...transformOps, setLineCap(LineCapStyle.Butt));
        for (const e of edgeLines) {
          if (e.thick <= 0) continue;
          ops.push(
            setLineWidth(e.thick),
            setDashPattern(getDash(e.thick), 0),
            moveTo(e.sx, e.sy),
            lineTo(e.ex, e.ey),
            stroke(),
          );
        }
        ops.push(popGraphicsState());
        page.pushOperators(...ops);
      }
      return;
    }

    // 둥근 모서리 테두리.
    const uniform =
      tTop > 0 && tTop === tRight && tRight === tBottom && tBottom === tLeft;

    if (uniform) {
      const inset = tTop / 2;
      const strokeRadii: PdfCornerRadiiPt = {
        tl: Math.max(0, radiiPt.tl - inset),
        tr: Math.max(0, radiiPt.tr - inset),
        br: Math.max(0, radiiPt.br - inset),
        bl: Math.max(0, radiiPt.bl - inset),
      };
      const pathRadii = rotated ? swapTopBottomRadii(strokeRadii) : strokeRadii;
      const dash = getDash(tTop);
      const rectX = rotated ? inset : baseX + inset;
      const rectY = rotated ? inset : baseY + inset;
      const rectW = baseW - tTop;
      const rectH = baseH - tTop;

      if (rectW > 0 && rectH > 0) {
        page.pushOperators(
          pushGraphicsState(),
          ...(gsOp !== null ? [gsOp] : []),
          ...strokeColorOps,
          ...transformOps,
          setLineWidth(tTop),
          ...(dash.length > 0 ? [setDashPattern(dash, 0)] : []),
          ...buildRoundedRectPdfPathOps(rectX, rectY, rectW, rectH, pathRadii),
          stroke(),
          popGraphicsState(),
        );
      }
    } else {
      // 비균일 두께 — 외곽/내측 둥근 사각형 사이의 링.
      const innerRadii: PdfCornerRadiiPt = {
        tl: Math.max(0, radiiPt.tl - Math.min(tLeft, tTop)),
        tr: Math.max(0, radiiPt.tr - Math.min(tRight, tTop)),
        br: Math.max(0, radiiPt.br - Math.min(tRight, tBottom)),
        bl: Math.max(0, radiiPt.bl - Math.min(tLeft, tBottom)),
      };
      const outerRadii = rotated ? swapTopBottomRadii(radiiPt) : radiiPt;
      const pathInnerRadii = rotated ? swapTopBottomRadii(innerRadii) : innerRadii;

      const innerLeft = tLeft;
      const innerRight = baseW - tRight;
      const innerTop = tTop;
      const innerBottom = baseH - tBottom;
      const innerW = innerRight - innerLeft;
      const innerH = innerBottom - innerTop;
      const outerX = rotated ? 0 : baseX;
      const outerY = rotated ? 0 : baseY;
      const innerX = rotated ? innerLeft : baseX + innerLeft;
      const innerY = rotated ? innerTop : baseY + tBottom;

      const outerPathOps = [
        ...buildRoundedRectPdfPathOps(outerX, outerY, baseW, baseH, outerRadii),
        ...(innerW > 0 && innerH > 0
          ? buildRoundedRectPdfPathOps(innerX, innerY, innerW, innerH, pathInnerRadii)
          : []),
      ];

      if (config.style === 'solid') {
        page.pushOperators(
          pushGraphicsState(),
          ...(gsOp !== null ? [gsOp] : []),
          ...fillColorOps,
          ...transformOps,
          ...outerPathOps,
          PDFOperator.of(PDFOperatorNames.FillEvenOdd, []),
          popGraphicsState(),
        );
      } else {
        page.pushOperators(
          pushGraphicsState(),
          ...(gsOp !== null ? [gsOp] : []),
          ...strokeColorOps,
          ...transformOps,
          ...outerPathOps,
          clipEvenOdd(),
          endPath(),
        );

        const edges: Array<{ pathEdge: 'top' | 'right' | 'bottom' | 'left'; thick: number }> = [
          { pathEdge: rotated ? 'bottom' : 'top', thick: tTop },
          { pathEdge: 'right', thick: tRight },
          { pathEdge: rotated ? 'top' : 'bottom', thick: tBottom },
          { pathEdge: 'left', thick: tLeft },
        ];
        for (const { pathEdge, thick } of edges) {
          if (thick <= 0) continue;
          const inset = thick / 2;
          const edgeW = baseW - thick;
          const edgeH = baseH - thick;
          if (edgeW <= 0 || edgeH <= 0) continue;
          const edgeRadii: PdfCornerRadiiPt = {
            tl: Math.max(0, radiiPt.tl - inset),
            tr: Math.max(0, radiiPt.tr - inset),
            br: Math.max(0, radiiPt.br - inset),
            bl: Math.max(0, radiiPt.bl - inset),
          };
          const pathEdgeRadii = rotated ? swapTopBottomRadii(edgeRadii) : edgeRadii;
          const edgeX = rotated ? inset : baseX + inset;
          const edgeY = rotated ? inset : baseY + inset;
          const dash = getDash(thick);
          page.pushOperators(
            setLineWidth(thick),
            ...(dash.length > 0 ? [setDashPattern(dash, 0)] : []),
            ...buildRoundedRectEdgePathOps(edgeX, edgeY, edgeW, edgeH, pathEdgeRadii, pathEdge),
            stroke(),
          );
        }
        page.pushOperators(popGraphicsState());
      }
    }
    return;
  }

  // 기존 경로 (byte-identical).
  const effectiveProfile = config.profile ?? config.colorRegistry?.profile;
  const gsOp = buildOpacityGraphicsStateOperator(page, config.opacity, config.opacity, effectiveProfile);
  if (gsOp) page.pushOperators(pushGraphicsState(), gsOp);
  try {
    const legacySourceColor =
      config.resolvedColor?.kind === 'cmyk'
        ? config.resolvedColor.cmyk
        : config.color;
    const borderColor = toPdfTargetColor(legacySourceColor, config.targetColorSpace, { ...(config.allowUnprofiledFallback !== undefined && { allowUnprofiledFallback: config.allowUnprofiledFallback }) });

    // 회전 존재 (docs/ENGINE.md § 13.3): rect.x/y = 변환 적용 원점(T·로컬 (0,0)).
    if (config.shape === 'ellipse') {
      const t = Math.max(tTop, tRight, tBottom, tLeft);
      if (t > 0) {
        const dash = getDash(t);
        const inset = t / 2;
        const pathW = baseW - t;
        const pathH = baseH - t;
        if (pathW > 0 && pathH > 0) {
          page.pushOperators(
            pushGraphicsState(),
            ...(rotated
              ? [
                  translate(baseX, pdfHeightPt - config.rect.y * MM_TO_PT),
                  rotateDegrees(-rotationDeg),
                  scale(1, -1),
                ]
              : []),
            setLineWidth(t),
            setStrokingColor(borderColor),
            ...(dash.length > 0 ? [setDashPattern(dash, 0)] : []),
            ...buildEllipsePdfPathOps(rotated ? inset : baseX + inset, rotated ? inset : baseY + inset, pathW, pathH),
            stroke(),
            popGraphicsState(),
          );
        }
      }
      return;
    }

    if (!hasRadius) {
      if (rotated) {
        page.pushOperators(
          pushGraphicsState(),
          translate(baseX, pdfHeightPt - config.rect.y * MM_TO_PT),
          rotateDegrees(-rotationDeg),
          scale(1, -1),
        );
        const drawLineLocal = (start: { x: number; y: number }, end: { x: number; y: number }, thick: number): void => {
          if (thick <= 0) return;
          const dash = getDash(thick);
          const drawOptions: Parameters<typeof page.drawLine>[0] = {
            start,
            end,
            thickness: thick,
            color: borderColor,
            lineCap: LineCapStyle.Butt,
          };
          if (dash.length > 0) {
            drawOptions.dashArray = dash;
          }
          page.drawLine(drawOptions);
        };

        drawLineLocal(
          { x: 0, y: tTop / 2 },
          { x: baseW, y: tTop / 2 },
          tTop,
        );
        drawLineLocal(
          { x: 0, y: baseH - (tBottom / 2) },
          { x: baseW, y: baseH - (tBottom / 2) },
          tBottom,
        );
        drawLineLocal(
          { x: tLeft / 2, y: tTop },
          { x: tLeft / 2, y: baseH - tBottom },
          tLeft,
        );
        drawLineLocal(
          { x: baseW - (tRight / 2), y: tTop },
          { x: baseW - (tRight / 2), y: baseH - tBottom },
          tRight,
        );

        page.pushOperators(popGraphicsState());
        return;
      }

      const drawLine = (start: { x: number; y: number }, end: { x: number; y: number }, thick: number): void => {
        if (thick <= 0) return;
        const dash = getDash(thick);
        const drawOptions: Parameters<typeof page.drawLine>[0] = {
          start,
          end,
          thickness: thick,
          color: borderColor,
          lineCap: LineCapStyle.Butt,
        };
        if (dash.length > 0) {
          drawOptions.dashArray = dash;
        }
        page.drawLine(drawOptions);
      };

      drawLine(
        { x: baseX, y: baseY + baseH - (tTop / 2) },
        { x: baseX + baseW, y: baseY + baseH - (tTop / 2) },
        tTop,
      );

      drawLine(
        { x: baseX, y: baseY + (tBottom / 2) },
        { x: baseX + baseW, y: baseY + (tBottom / 2) },
        tBottom,
      );

      drawLine(
        { x: baseX + (tLeft / 2), y: baseY + tBottom },
        { x: baseX + (tLeft / 2), y: baseY + baseH - tTop },
        tLeft,
      );

      drawLine(
        { x: baseX + baseW - (tRight / 2), y: baseY + tBottom },
        { x: baseX + baseW - (tRight / 2), y: baseY + baseH - tTop },
        tRight,
      );
      return;
    }

    // 둥근 모서리 테두리.
    const uniform =
      tTop > 0 && tTop === tRight && tRight === tBottom && tBottom === tLeft;

    page.pushOperators(
      pushGraphicsState(),
      ...(rotated
        ? [
            translate(baseX, pdfHeightPt - config.rect.y * MM_TO_PT),
            rotateDegrees(-rotationDeg),
            scale(1, -1),
          ]
        : []),
    );

    if (uniform) {
      const inset = tTop / 2;
      const strokeRadii: PdfCornerRadiiPt = {
        tl: Math.max(0, radiiPt.tl - inset),
        tr: Math.max(0, radiiPt.tr - inset),
        br: Math.max(0, radiiPt.br - inset),
        bl: Math.max(0, radiiPt.bl - inset),
      };
      const pathRadii = rotated ? swapTopBottomRadii(strokeRadii) : strokeRadii;
      const dash = getDash(tTop);
      const rectX = rotated ? inset : baseX + inset;
      const rectY = rotated ? inset : baseY + inset;
      const rectW = baseW - tTop;
      const rectH = baseH - tTop;

      if (rectW > 0 && rectH > 0) {
        page.pushOperators(
          setLineWidth(tTop),
          setStrokingColor(borderColor),
          ...(dash.length > 0 ? [setDashPattern(dash, 0)] : []),
          ...buildRoundedRectPdfPathOps(rectX, rectY, rectW, rectH, pathRadii),
          stroke(),
        );
      }
    } else {
      const innerRadii: PdfCornerRadiiPt = {
        tl: Math.max(0, radiiPt.tl - Math.min(tLeft, tTop)),
        tr: Math.max(0, radiiPt.tr - Math.min(tRight, tTop)),
        br: Math.max(0, radiiPt.br - Math.min(tRight, tBottom)),
        bl: Math.max(0, radiiPt.bl - Math.min(tLeft, tBottom)),
      };
      const outerRadii = rotated ? swapTopBottomRadii(radiiPt) : radiiPt;
      const pathInnerRadii = rotated ? swapTopBottomRadii(innerRadii) : innerRadii;

      const innerLeft = tLeft;
      const innerRight = baseW - tRight;
      const innerTop = tTop;
      const innerBottom = baseH - tBottom;
      const innerW = innerRight - innerLeft;
      const innerH = innerBottom - innerTop;
      const outerX = rotated ? 0 : baseX;
      const outerY = rotated ? 0 : baseY;
      const innerX = rotated ? innerLeft : baseX + innerLeft;
      const innerY = rotated ? innerTop : baseY + tBottom;

      const outerPathOps = [
        ...buildRoundedRectPdfPathOps(outerX, outerY, baseW, baseH, outerRadii),
        ...(innerW > 0 && innerH > 0
          ? buildRoundedRectPdfPathOps(innerX, innerY, innerW, innerH, pathInnerRadii)
          : []),
      ];

      if (config.style === 'solid') {
        page.pushOperators(
          setFillingColor(borderColor),
          ...outerPathOps,
          PDFOperator.of(PDFOperatorNames.FillEvenOdd, []),
        );
      } else {
        page.pushOperators(
          ...outerPathOps,
          clipEvenOdd(),
          endPath(),
          setStrokingColor(borderColor),
        );

        const edges: Array<{ pathEdge: 'top' | 'right' | 'bottom' | 'left'; thick: number }> = [
          { pathEdge: rotated ? 'bottom' : 'top', thick: tTop },
          { pathEdge: 'right', thick: tRight },
          { pathEdge: rotated ? 'top' : 'bottom', thick: tBottom },
          { pathEdge: 'left', thick: tLeft },
        ];
        for (const { pathEdge, thick } of edges) {
          if (thick <= 0) continue;
          const inset = thick / 2;
          const edgeW = baseW - thick;
          const edgeH = baseH - thick;
          if (edgeW <= 0 || edgeH <= 0) continue;
          const edgeRadii: PdfCornerRadiiPt = {
            tl: Math.max(0, radiiPt.tl - inset),
            tr: Math.max(0, radiiPt.tr - inset),
            br: Math.max(0, radiiPt.br - inset),
            bl: Math.max(0, radiiPt.bl - inset),
          };
          const pathEdgeRadii = rotated ? swapTopBottomRadii(edgeRadii) : edgeRadii;
          const edgeX = rotated ? inset : baseX + inset;
          const edgeY = rotated ? inset : baseY + inset;
          const dash = getDash(thick);
          page.pushOperators(
            setLineWidth(thick),
            ...(dash.length > 0 ? [setDashPattern(dash, 0)] : []),
            ...buildRoundedRectEdgePathOps(edgeX, edgeY, edgeW, edgeH, pathEdgeRadii, pathEdge),
            stroke(),
          );
        }
      }
    }

    page.pushOperators(popGraphicsState());
  } finally {
    if (gsOp) page.pushOperators(popGraphicsState());
  }
};
