import type { PDFPage } from 'pdf-lib';
import {
  pushGraphicsState,
  popGraphicsState,
  translate,
  rotateDegrees,
  scale,
  rectangle,
  fill,
} from 'pdf-lib';
import type { CMYKColor } from './draw-border.js';
import {
  MM_TO_PT,
  toPdfTargetColor,
  emitFillColorOps,
  isResolvedOverprint,
  isResolvedExplicitKnockout,
  getResolvedOverprintMode,
  type PdfColorTargetSpace,
} from './pdf-units.js';
import type { ResolvedPdfColor, PdfColorSpaceRegistry, PdfSpotProfile } from './spot-color-space.js';
import { buildOverprintGraphicsStateOperator } from './overprint-gs.js';

/**
 * 텍스트 장식선(밑줄/취소선) 세그먼트 (절대 mm 좌표).
 *
 * `layout-element`의 `PrintPostDecoration`과 동일한 구조.
 * `TextFrameEngine._computeDecorations()` 결과를 문서 절대 좌표로 변환한 값이다.
 */
export type TextDecoration = {
  /** 선 종류 */
  kind: 'underline' | 'breakline';

  /**
   * 지면 기준 절대 X (mm).
   * `rotation`이 지정되면 변환 적용 원점(T·로컬 (0,0))이다 (docs/ENGINE.md § 13.3).
   */
  x: number;

  /** 지면 기준 절대 Y (mm). `rotation` 지정 시 위와 동일 프레임. */
  y: number;

  /** 선 폭 (mm) — 로컬 크기 */
  width: number;

  /** 선 두께 (mm) — 로컬 크기 */
  height: number;

  /** 선 색상 (CMYK) */
  color: CMYKColor;

  /** 해소된 별색/프로세스 색상 (원시 오퍼레이터 경로). */
  resolvedColor?: ResolvedPdfColor;
};

/**
 * 장식선 그리기 설정.
 */
export type DrawTextDecorationsConfig = {
  decorations: TextDecoration[];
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
 * PDF 페이지에 텍스트 장식선(밑줄/취소선) 세그먼트들을 그린다.
 *
 * `decorations`는 `TextFrameEngine._computeDecorations()`가 산출한 run 단위
 * 세그먼트(절대 mm 좌표)이며, 화면에서 그려지는 실제 선 div와 동일한 엔진 좌표다.
 * 두께(`height`)가 0 이하인 세그먼트는 건너뛴다. 별색·오버프린트·반투명 세그먼트는
 * 원시 오퍼레이터(`q → gs → cs/scn → re → f → Q`)로 개별 래핑한다.
 *
 * @param page - 장식선을 그릴 PDF 페이지 (`pdf-lib` `PDFPage`)
 * @param config - {@link DrawTextDecorationsConfig}
 * @returns {void}
 *
 * @example
 * ```ts
 * drawTextDecorations(page, {
 *   decorations: [
 *     {
 *       kind: 'underline',
 *       x: 100, y: 200, width: 30, height: 0.2,
 *       color: { c: 0, m: 0, y: 0, k: 255 },
 *     },
 *   ],
 * });
 * ```
 */
export const drawTextDecorations = (
  page: PDFPage,
  config: DrawTextDecorationsConfig,
): void => {
  if (config.decorations.length === 0) return;
  const { height: pdfHeightPt } = page.getSize();

  // 회전 존재 (docs/ENGINE.md § 13.3): deco 원점도 T·로컬.
  const rotationDeg = config.rotation;
  const rotated = rotationDeg !== undefined && Number.isFinite(rotationDeg) && Math.abs(rotationDeg) >= 1e-9;

  for (const deco of config.decorations) {
    if (deco.height <= 0 || deco.width <= 0) continue;

    const resolved: ResolvedPdfColor =
      deco.resolvedColor ?? { kind: 'cmyk', cmyk: deco.color };
    if (resolved.kind === 'none') continue;

    const wPt = deco.width * MM_TO_PT;
    const hPt = deco.height * MM_TO_PT;
    const xPt = deco.x * MM_TO_PT;
    const yTopPt = deco.y * MM_TO_PT;
    // PDF 좌하단 원점 — 선의 하단 = pdfHeightPt − (y + height)
    const yPt = pdfHeightPt - (deco.y + deco.height) * MM_TO_PT;

    // 기존 경로(byte-identical): 순수 CMYK + 오버프린트 없음 + 불투명.
    const isLegacy =
      (deco.resolvedColor === undefined
      || (deco.resolvedColor.kind === 'cmyk'
        && deco.resolvedColor.overprint === undefined
        && deco.resolvedColor.overprintMode === undefined))
      && (config.opacity === undefined || (Number.isFinite(config.opacity) && config.opacity >= 1));

    if (isLegacy) {
      const legacyColor =
        deco.resolvedColor?.kind === 'cmyk' ? deco.resolvedColor.cmyk : deco.color;
      const color = toPdfTargetColor(legacyColor, config.targetColorSpace, { ...(config.allowUnprofiledFallback !== undefined && { allowUnprofiledFallback: config.allowUnprofiledFallback }) });
      if (rotated) {
        page.pushOperators(
          pushGraphicsState(),
          translate(xPt, pdfHeightPt - yTopPt),
          rotateDegrees(-rotationDeg),
          scale(1, -1),
        );
        page.drawRectangle({ x: 0, y: -hPt, width: wPt, height: hPt, color });
        page.pushOperators(popGraphicsState());
        continue;
      }

      page.drawRectangle({ x: xPt, y: yPt, width: wPt, height: hPt, color });
      continue;
    }

    const fillColorOps = emitFillColorOps(page, resolved, config.colorRegistry, {
      targetColorSpace: config.targetColorSpace,
      allowUnprofiledFallback: config.allowUnprofiledFallback,
    });
    if (fillColorOps === null) continue;

    const effectiveProfile = config.profile ?? config.colorRegistry?.profile;
    const gsOp = buildOverprintGraphicsStateOperator(page, {
      fillOpacity: config.opacity,
      strokeOpacity: 1,
      fillOverprint: isResolvedOverprint(resolved),
      overprintMode: getResolvedOverprintMode(resolved),
      explicitKnockout: isResolvedExplicitKnockout(resolved),
      ...(effectiveProfile !== undefined && { profile: effectiveProfile }),
    });

    page.pushOperators(
      pushGraphicsState(),
      ...(gsOp !== null ? [gsOp] : []),
      ...fillColorOps,
      ...(rotated
        ? [
            translate(xPt, pdfHeightPt - yTopPt),
            rotateDegrees(-rotationDeg),
            scale(1, -1),
          ]
        : []),
      rectangle(rotated ? 0 : xPt, rotated ? -hPt : yPt, wPt, hPt),
      fill(),
      popGraphicsState(),
    );
  }
};
