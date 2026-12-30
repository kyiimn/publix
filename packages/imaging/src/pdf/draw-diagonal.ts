import {
  LineCapStyle,
  pushGraphicsState,
  popGraphicsState,
  translate,
  rotateDegrees,
  scale,
  setLineWidth,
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
 * 셀 대각선 (절대 mm 좌표).
 *
 * `layout-element`의 `PrintPostDiagonal`과 동일한 구조.
 * 셀 내부에 그려지는 대각선으로, 보더 공유 대상이 아니다.
 */
export type TableDiagonal = {
  /** 대각선 방향 */
  direction: 'tl-br' | 'tr-bl';

  /** 시작점 X (mm, 절대) */
  x1: number;

  /** 시작점 Y (mm, 절대) */
  y1: number;

  /** 끝점 X (mm, 절대) */
  x2: number;

  /** 끝점 Y (mm, 절대) */
  y2: number;

  /** 선 두께 (mm) */
  width: number;

  /** 선 색상 (CMYK) */
  color: CMYKColor;

  /** 해소된 별색/프로세스 색상 (원시 오퍼레이터 경로). */
  resolvedColor?: ResolvedPdfColor;
};

/**
 * 대각선 그리기 설정.
 */
export type DrawDiagonalsConfig = {
  diagonals: TableDiagonal[];
  /** Target OutputIntent colour space (default 'CMYK'). */
  targetColorSpace?: PdfColorTargetSpace;
  /** Explicit legacy unprofiled Gray/RGB fallback opt-in (non-PDF/X callers only). */
  allowUnprofiledFallback?: boolean;
  /** 유효 누적 회전 각도 (도, `[-180, 180)`). `undefined` = 회전 없음. */
  rotation?: number;
  /** 객체 불투명도 (0~1). 생략 또는 1이면 불투명 */
  opacity?: number;
  /** 별색/DeviceN 색상 공간 등록을 위한 페이지 로컬 레지스트리. */
  colorRegistry?: PdfColorSpaceRegistry;
  /** 대상 PDF/X 프로파일. `'pdfx1a'` 지정 시 `opacity < 1` 투명도 출력을 거부한다. */
  profile?: PdfSpotProfile;
};

/**
 * PDF 페이지에 셀 대각선들을 그린다.
 *
 * 각 대각선은 셀 내부에 그려지며, 보더 공유 대상이 아니다.
 * `direction`이 `'tl-br'`이면 좌상단→우하단, `'tr-bl'`이면 우상단→좌하단이다.
 * 별색·오버프린트·반투명 대각선은 원시 오퍼레이터로 개별 래핑한다.
 *
 * @param page - 대각선을 그릴 PDF 페이지 (`pdf-lib` `PDFPage`)
 * @param config - {@link DrawDiagonalsConfig}
 * @returns {void}
 *
 * @example
 * ```ts
 * drawDiagonals(page, {
 *   diagonals: [
 *     {
 *       direction: 'tl-br',
 *       x1: 100, y1: 200, x2: 400, y2: 500,
 *       width: 1, color: { c: 0, m: 0, y: 0, k: 255 },
 *     },
 *   ],
 * });
 * ```
 */
export const drawDiagonals = (
  page: PDFPage,
  config: DrawDiagonalsConfig,
): void => {
  const { height: pdfHeightPt } = page.getSize();
  const rotationDeg = config.rotation;
  const rotated = rotationDeg !== undefined && Number.isFinite(rotationDeg) && Math.abs(rotationDeg) >= 1e-9;

  for (const diag of config.diagonals) {
    if (diag.width <= 0) continue;

    const resolved: ResolvedPdfColor =
      diag.resolvedColor ?? { kind: 'cmyk', cmyk: diag.color };
    if (resolved.kind === 'none') continue;

    const thicknessPt = diag.width * MM_TO_PT;
    const x1Pt = diag.x1 * MM_TO_PT;
    const y1Pt = diag.y1 * MM_TO_PT;
    const x2Pt = diag.x2 * MM_TO_PT;
    const y2Pt = diag.y2 * MM_TO_PT;
    const localDxPt = x2Pt - x1Pt;
    const localDyPt = y2Pt - y1Pt;

    // 기존 경로(byte-identical): 순수 CMYK + 오버프린트 없음 + 불투명.
    const isLegacy =
      (diag.resolvedColor === undefined
      || (diag.resolvedColor.kind === 'cmyk'
        && diag.resolvedColor.overprint === undefined
        && diag.resolvedColor.overprintMode === undefined))
      && (config.opacity === undefined || (Number.isFinite(config.opacity) && config.opacity >= 1));

    if (isLegacy) {
      const legacyColor =
        diag.resolvedColor?.kind === 'cmyk' ? diag.resolvedColor.cmyk : diag.color;
      const color = toPdfTargetColor(legacyColor, config.targetColorSpace, { ...(config.allowUnprofiledFallback !== undefined && { allowUnprofiledFallback: config.allowUnprofiledFallback }) });
      if (rotated) {
        page.pushOperators(
          pushGraphicsState(),
          translate(x1Pt, pdfHeightPt - y1Pt),
          rotateDegrees(-rotationDeg),
          scale(1, -1),
        );
        page.drawLine({
          start: { x: 0, y: 0 },
          end: { x: localDxPt, y: localDyPt },
          thickness: thicknessPt,
          color,
          lineCap: LineCapStyle.Butt,
        });
        page.pushOperators(popGraphicsState());
        continue;
      }
      page.drawLine({
        start: { x: x1Pt, y: pdfHeightPt - y1Pt },
        end: { x: x2Pt, y: pdfHeightPt - y2Pt },
        thickness: thicknessPt,
        color,
        lineCap: LineCapStyle.Butt,
      });
      continue;
    }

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

    page.pushOperators(
      pushGraphicsState(),
      ...(gsOp !== null ? [gsOp] : []),
      ...strokeColorOps,
      ...(rotated
        ? [
            translate(x1Pt, pdfHeightPt - y1Pt),
            rotateDegrees(-rotationDeg),
            scale(1, -1),
          ]
        : []),
      setLineWidth(thicknessPt),
      setLineCap(LineCapStyle.Butt),
      rotated
        ? moveTo(0, 0)
        : moveTo(x1Pt, pdfHeightPt - y1Pt),
      rotated
        ? lineTo(localDxPt, localDyPt)
        : lineTo(x2Pt, pdfHeightPt - y2Pt),
      stroke(),
      popGraphicsState(),
    );
  }
};
