import {
  LineCapStyle,
  pushGraphicsState,
  popGraphicsState,
  translate,
  rotateDegrees,
  scale,
  setLineWidth,
  setDashPattern,
  setStrokingCmykColor,
  setFillingCmykColor,
  stroke,
  clipEvenOdd,
  endPath,
  PDFOperator,
  PDFOperatorNames,
} from 'pdf-lib';
import type { PDFPage } from 'pdf-lib';
import { MM_TO_PT, toPdfCmyk } from './pdf-units.js';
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
  const gsOp = buildOpacityGraphicsStateOperator(page, config.opacity);
  if (gsOp) page.pushOperators(pushGraphicsState(), gsOp);
  try {
  const { height: pdfHeightPt } = page.getSize();

  const baseW = config.rect.width * MM_TO_PT;
  const baseH = config.rect.height * MM_TO_PT;
  const baseX = config.rect.x * MM_TO_PT;
  const baseY = pdfHeightPt - (config.rect.y * MM_TO_PT) - baseH;

  const tTop = config.width.top * MM_TO_PT;
  const tBottom = config.width.bottom * MM_TO_PT;
  const tLeft = config.width.left * MM_TO_PT;
  const tRight = config.width.right * MM_TO_PT;

  const borderColor = toPdfCmyk(config.color);

  const getDash = (thick: number): number[] => {
    if (config.style === 'dashed') return [thick * 3, thick * 1.5];
    if (config.style === 'dotted') return [thick, thick];
    return [];
  };

  const rotationDeg = config.rotation;
  const rotated = rotationDeg !== undefined && Math.abs(rotationDeg) >= 1e-9;

  const radiiPt: PdfCornerRadiiPt = cornerRadiiMmToPt(config.borderRadius);
  const hasRadius =
    radiiPt.tl > 0 || radiiPt.tr > 0 || radiiPt.br > 0 || radiiPt.bl > 0;

  // 회전 존재 (docs/ENGINE.md § 13.3): rect.x/y = 변환 적용 원점(T·로컬 (0,0)),
  // θ는 화면(y-down) 반시계 + 부호이므로 PDF(y-up)에서는 −θ가 된다.
  // 로컬 보더 오프셋은 화면 y-down 형태(원점 (0,0) = 로컬 좌상단, y는 아래로 +)로
  // 기술되므로 회전 뒤 scale(1, −1)로 로컬 프레임을 y 뒤집는다:
  //   화면 로컬 (px, py) → PDF 로컬 (px, −py) (§3.1 재구성 공식의 y 반전).
  // translate 앵커는 rect의 좌하단(baseY = H − y − h)이 아니라 로컬 (0,0)의
  // P 좌표(baseY = H − y)다 — 축정렬 경로와 이 점이 다르다.
  // 회전 없으면 기존 경로 (byte-identical).
  if (config.shape === 'ellipse') {
    // 타원 테두리 — 균일 두께 단일 스트로크 (§2.3 스펙). 4면 두께 최댓값 t를
    // 사용하고, 외곽에서 t/2 내측 축소 타원을 중심선으로 스트로크한다 (rect
    // 균일 테두리의 중심선 개념과 동일). dash 계수는 getDash와 동일.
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
          setStrokingCmykColor(borderColor.cyan, borderColor.magenta, borderColor.yellow, borderColor.key),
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

      // 로컬 프레임(scale(1,−1) 후): 화면 로컬 y-down 오프셋 그대로 소비한다 —
      // 상단 보더(화면 로컬 y≈0)는 로컬 y≈0, 하단 보더는 로컬 y≈H.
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
  // 반경은 화면 기준으로 계산한 뒤, 회전(y-down)이면 상/하단을 교환해 경로 빌더에 넘긴다.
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
    // 균일 두께 — 중심선 둥근 사각형 스트로크 (dash 지원).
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
        setStrokingCmykColor(borderColor.cyan, borderColor.magenta, borderColor.yellow, borderColor.key),
        ...(dash.length > 0 ? [setDashPattern(dash, 0)] : []),
        ...buildRoundedRectPdfPathOps(rectX, rectY, rectW, rectH, pathRadii),
        stroke(),
      );
    }
  } else {
    // 비균일 두께 — 외곽/내측 둥근 사각형 사이의 링을 even-odd fill(f*)로 칠한다.
    // (dash는 스트로크 전용이므로 비균일 둥근 테두리는 실선으로 채운다.)
    const innerRadii: PdfCornerRadiiPt = {
      tl: Math.max(0, radiiPt.tl - Math.min(tLeft, tTop)),
      tr: Math.max(0, radiiPt.tr - Math.min(tRight, tTop)),
      br: Math.max(0, radiiPt.br - Math.min(tRight, tBottom)),
      bl: Math.max(0, radiiPt.bl - Math.min(tLeft, tBottom)),
    };
    const outerRadii = rotated ? swapTopBottomRadii(radiiPt) : radiiPt;
    const pathInnerRadii = rotated ? swapTopBottomRadii(innerRadii) : innerRadii;

    // 내측 사각형(화면 기준 인셋) — 회전(y-down)과 비회전(y-up)에서 y 원점이 다르다.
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
        setFillingCmykColor(borderColor.cyan, borderColor.magenta, borderColor.yellow, borderColor.key),
        ...outerPathOps,
        PDFOperator.of(PDFOperatorNames.FillEvenOdd, []),
      );
    } else {
      // 비균일 점선/파선: 외곽/내측 링으로 클리핑(W* n)한 뒤, 두께 > 0인 각 변을
      // 해당 변의 두께/대시 패턴으로 개별 스트로크한다.
      page.pushOperators(
        ...outerPathOps,
        clipEvenOdd(),
        endPath(),
        setStrokingCmykColor(borderColor.cyan, borderColor.magenta, borderColor.yellow, borderColor.key),
      );

      // 회전(y-down)에서는 경로 빌더의 'top'이 화면 하단, 'bottom'이 화면 상단이다.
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
