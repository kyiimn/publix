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
  moveTo,
  lineTo,
  stroke,
} from 'pdf-lib';
import type { PDFPage } from 'pdf-lib';
import type { CMYKColor } from './draw-border.js';
import {
  MM_TO_PT,
  toPdfTargetColor,
  emitStrokeColorOps,
  isResolvedOverprint,
  getResolvedOverprintMode,
  type PdfColorTargetSpace,
} from './pdf-units.js';
import type { ResolvedPdfColor, PdfColorSpaceRegistry, PdfSpotProfile } from './spot-color-space.js';
import { buildOverprintGraphicsStateOperator } from './overprint-gs.js';

/**
 * 테이블 보더 엣지 (절대 mm 좌표).
 *
 * `layout-element`의 `PrintPostBorderEdge`와 동일한 구조.
 * `TableBorderStore.toSegments()`가 테이블 면 기반으로 해석한 보더 선분을
 * 절대 mm 좌표로 변환한 것이다. `x`/`y`는 보더 면의 시작 좌표(셀 경계)이며,
 * 보더 두께에 따른 외곽/내부 정렬은 `lineIndex`와 `rowCount`/`colCount`로
 * 계산한다 (EDITING_TABLE.md 9.4 규칙).
 */
export type TableBorderEdge = {
  /** 엣지 방향 */
  direction: 'horizontal' | 'vertical';

  /** 시작 X (mm, 절대) */
  x: number;

  /** 시작 Y (mm, 절대) */
  y: number;

  /** 엣지 길이 (mm) */
  length: number;

  /** 보더 두께 (mm) */
  width: number;

  /** 보더 색상 (CMYK) */
  color: CMYKColor;

  /** 보더 스타일 */
  style: 'solid' | 'dotted' | 'dashed';

  /**
   * 그리드 라인 인덱스.
   * 수평: 0~rowCount. 수직: 0~colCount.
   * 외곽 판정은 `rowCount`/`colCount`와 함께 수행.
   */
  lineIndex: number;

  /** 해소된 별색/프로세스 색상 (원시 오퍼레이터 경로). */
  resolvedColor?: ResolvedPdfColor;
};

/**
 * 테이블 보더 엣지 그리기 설정.
 */
export type DrawTableBorderEdgesConfig = {
  edges: TableBorderEdge[];
  /** Target OutputIntent colour space (default 'CMYK'). */
  targetColorSpace?: PdfColorTargetSpace;
  /** Explicit legacy unprofiled Gray/RGB fallback opt-in (non-PDF/X callers only). */
  allowUnprofiledFallback?: boolean;
  /** 테이블 행 수. 외곽 하단 보더 판정용. */
  rowCount: number;
  /** 테이블 열 수. 외곽 우측 보더 판정용. */
  colCount: number;
  /**
   * 유효 누적 회전 각도 (도, `[-180, 180)`). `undefined` = 회전 없음.
   * 회전 존재 시 엣지 `x`/`y`는 변환 적용 원점(T·로컬 (0,0))이고
   * `length`는 로컬 길이다 (docs/ENGINE.md § 13.3).
   */
  rotation?: number;
  /** 객체 불투명도 (0~1). 생략 또는 1이면 불투명 */
  opacity?: number;
  /** 별색/DeviceN 색상 공간 등록을 위한 페이지 로컬 레지스트리. */
  colorRegistry?: PdfColorSpaceRegistry;
  /** 대상 PDF/X 프로파일. `'pdfx1a'` 지정 시 `opacity < 1` 투명도 출력을 거부한다. */
  profile?: PdfSpotProfile;
};

/**
 * PDF 페이지에 테이블 보더 엣지들을 그린다.
 *
 * 각 엣지는 `TableBorderStore.toSegments()`가 테이블 면 기반으로 해석한 결과를
 * 절대 mm 좌표로 변환한 것이다. `x`/`y`는 보더 면의 시작 좌표(셀 경계)이며,
 * `lineIndex`와 `rowCount`/`colCount`로 외곽/내부 보더 정렬을 계산한다
 * (EDITING_TABLE.md 9.4 규칙):
 *
 * - 외곽 상단/좌측 (`lineIndex === 0`): 보더를 테이블 안쪽으로만 그린다
 *   (시작 좌표 유지, 두께가 안쪽으로 확장)
 * - 외곽 하단/우측 (`lineIndex === rowCount`/`colCount`): 보더를 테이블 안쪽으로만 그린다
 *   (시작 좌표에서 두께만큼 뒤로 밀림)
 * - 내부: 보더를 셀 경계 중심에 양분하여 그린다 (시작 좌표에서 두께/2 뒤로 밀림)
 *
 * 보더 두께(`width`)가 0 이하인 엣지는 건너뛴다. 별색·오버프린트·반투명 엣지는
 * 원시 오퍼레이터(`q → gs → CS/SCN → w/d/J/m/l/S → Q`)로 개별 래핑한다.
 *
 * @param page - 보더를 그릴 PDF 페이지 (`pdf-lib` `PDFPage`)
 * @param config - {@link DrawTableBorderEdgesConfig}
 * @returns {void}
 *
 * @example
 * ```ts
 * drawTableBorderEdges(page, {
 *   rowCount: 3,
 *   colCount: 3,
 *   edges: [
 *     {
 *       direction: 'horizontal',
 *       x: 100, y: 200, length: 300, width: 1,
 *       color: { c: 0, m: 0, y: 0, k: 255 },
 *       style: 'solid',
 *       lineIndex: 0,
 *     },
 *   ],
 * });
 * ```
 */
export const drawTableBorderEdges = (
  page: PDFPage,
  config: DrawTableBorderEdgesConfig,
): void => {
  const { height: pdfHeightPt } = page.getSize();
  const { edges, rowCount, colCount } = config;

  // 회전 존재 (docs/ENGINE.md § 13.3): 엣지 원점도 T·로컬 — 보더는 글자/
  // 배경과 같은 회전 프레임에서 그려져야 한다.
  const rotationDeg = config.rotation;
  const rotated = rotationDeg !== undefined && Number.isFinite(rotationDeg) && Math.abs(rotationDeg) >= 1e-9;

  for (const edge of edges) {
    if (edge.width <= 0) continue;

    const resolved: ResolvedPdfColor =
      edge.resolvedColor ?? { kind: 'cmyk', cmyk: edge.color };
    if (resolved.kind === 'none') continue;

    const isOuterTopOrLeft = edge.lineIndex === 0;
    const isOuterBottom = edge.direction === 'horizontal' && edge.lineIndex === rowCount;
    const isOuterRight = edge.direction === 'vertical' && edge.lineIndex === colCount;
    const isOuterBottomOrRight = isOuterBottom || isOuterRight;

    const centerShiftMm = isOuterTopOrLeft
      ? edge.width / 2
      : isOuterBottomOrRight
        ? -edge.width / 2
        : 0;

    const thicknessPt = edge.width * MM_TO_PT;
    const lengthPt = edge.length * MM_TO_PT;
    const centerShiftPt = centerShiftMm * MM_TO_PT;

    const dash: number[] =
      edge.style === 'dashed'
        ? [thicknessPt * 3, thicknessPt * 1.5]
        : edge.style === 'dotted'
          ? [thicknessPt, thicknessPt]
          : [];

    const start = edge.direction === 'horizontal'
      ? { x: 0, y: centerShiftPt }
      : { x: centerShiftPt, y: 0 };
    const end = edge.direction === 'horizontal'
      ? { x: lengthPt, y: centerShiftPt }
      : { x: centerShiftPt, y: lengthPt };

    // 기존 경로(byte-identical): 순수 CMYK + 오버프린트 없음 + 불투명.
    const isLegacy =
      (edge.resolvedColor === undefined
      || (edge.resolvedColor.kind === 'cmyk'
        && edge.resolvedColor.overprint === undefined
        && edge.resolvedColor.overprintMode === undefined))
      && (config.opacity === undefined || (Number.isFinite(config.opacity) && config.opacity >= 1));

    if (isLegacy) {
      const legacyColor =
        edge.resolvedColor?.kind === 'cmyk' ? edge.resolvedColor.cmyk : edge.color;
      const color = toPdfTargetColor(legacyColor, config.targetColorSpace, { ...(config.allowUnprofiledFallback !== undefined && { allowUnprofiledFallback: config.allowUnprofiledFallback }) });
      if (rotated) {
        page.pushOperators(
          pushGraphicsState(),
          translate(edge.x * MM_TO_PT, pdfHeightPt - edge.y * MM_TO_PT),
          rotateDegrees(-rotationDeg),
          scale(1, -1),
        );
        page.drawLine({
          start,
          end,
          thickness: thicknessPt,
          color,
          lineCap: LineCapStyle.Butt,
          ...(dash.length > 0 && { dashArray: dash }),
        });
        page.pushOperators(popGraphicsState());
        continue;
      }

      const absStart = edge.direction === 'horizontal'
        ? { x: edge.x * MM_TO_PT, y: pdfHeightPt - (edge.y + centerShiftMm) * MM_TO_PT }
        : { x: (edge.x + centerShiftMm) * MM_TO_PT, y: pdfHeightPt - (edge.y * MM_TO_PT) };
      const absEnd = edge.direction === 'horizontal'
        ? { x: (edge.x + edge.length) * MM_TO_PT, y: pdfHeightPt - (edge.y + centerShiftMm) * MM_TO_PT }
        : { x: (edge.x + centerShiftMm) * MM_TO_PT, y: pdfHeightPt - (edge.y + edge.length) * MM_TO_PT };
      page.drawLine({
        start: absStart,
        end: absEnd,
        thickness: thicknessPt,
        color,
        lineCap: LineCapStyle.Butt,
        ...(dash.length > 0 && { dashArray: dash }),
      });
      continue;
    }

    // 원시 오퍼레이터 경로 (별색/오버프린트/반투명).
    const strokeColorOps = emitStrokeColorOps(page, resolved, config.colorRegistry, {
      targetColorSpace: config.targetColorSpace,
      allowUnprofiledFallback: config.allowUnprofiledFallback,
    });
    if (strokeColorOps === null) continue;

    const effectiveProfile = config.profile ?? config.colorRegistry?.profile;
    const gsOp = buildOverprintGraphicsStateOperator(page, {
      fillOpacity: config.opacity,
      strokeOpacity: config.opacity,
      fillOverprint: false,
      strokeOverprint: isResolvedOverprint(resolved),
      overprintMode: getResolvedOverprintMode(resolved),
      explicitKnockout: resolved.kind !== 'paper' && resolved.overprint === false,
      ...(effectiveProfile !== undefined && { profile: effectiveProfile }),
    });

    const absStart = rotated
      ? start
      : edge.direction === 'horizontal'
        ? { x: edge.x * MM_TO_PT, y: pdfHeightPt - (edge.y + centerShiftMm) * MM_TO_PT }
        : { x: (edge.x + centerShiftMm) * MM_TO_PT, y: pdfHeightPt - (edge.y * MM_TO_PT) };
    const absEnd = rotated
      ? end
      : edge.direction === 'horizontal'
        ? { x: (edge.x + edge.length) * MM_TO_PT, y: pdfHeightPt - (edge.y + centerShiftMm) * MM_TO_PT }
        : { x: (edge.x + centerShiftMm) * MM_TO_PT, y: pdfHeightPt - (edge.y + edge.length) * MM_TO_PT };

    page.pushOperators(
      pushGraphicsState(),
      ...(gsOp !== null ? [gsOp] : []),
      ...strokeColorOps,
      ...(rotated
        ? [
            translate(edge.x * MM_TO_PT, pdfHeightPt - edge.y * MM_TO_PT),
            rotateDegrees(-rotationDeg),
            scale(1, -1),
          ]
        : []),
      setLineWidth(thicknessPt),
      setLineCap(LineCapStyle.Butt),
      ...(dash.length > 0 ? [setDashPattern(dash, 0)] : []),
      moveTo(absStart.x, absStart.y),
      lineTo(absEnd.x, absEnd.y),
      stroke(),
      popGraphicsState(),
    );
  }
};
