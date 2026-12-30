import type { PDFPage, PDFOperator } from 'pdf-lib';
import {
  pushGraphicsState,
  popGraphicsState,
  translate,
  rotateDegrees,
  scale,
  setFillingColor,
  rectangle,
  fill,
} from 'pdf-lib';
import type { CMYKColor } from './draw-border.js';
import {
  MM_TO_PT,
  toPdfTargetColor,
  emitFillColorOps,
  isResolvedOverprint,
  getResolvedOverprintMode,
  type PdfColorTargetSpace,
} from './pdf-units.js';
import type { ResolvedPdfColor, PdfColorSpaceRegistry, PdfSpotProfile } from './spot-color-space.js';
import { buildRoundedRectPdfPathOps, swapTopBottomRadii, cornerRadiiMmToPt, type PdfCornerRadiiPt, type CornerRadiiMm } from './rounded-rect-path.js';
import { buildEllipsePdfPathOps } from './ellipse-path.js';
import { buildOpacityGraphicsStateOperator } from './opacity-gs.js';
import { buildOverprintGraphicsStateOperator } from './overprint-gs.js';

/**
 * 배경 그리기 설정.
 */
export type DrawBackgroundConfig = {
  /** 배경색 (CMYK). */
  color: CMYKColor;
  /** Target OutputIntent colour space (default `'CMYK'`). */
  targetColorSpace?: PdfColorTargetSpace;
  /** Explicit legacy unprofiled Gray/RGB fallback opt-in (non-PDF/X callers only). */
  allowUnprofiledFallback?: boolean;
  /**
   * 프레임 위치·크기 (mm 단위, `PrintPostDataRect`와 동일).
   * `rotation`이 지정되면 `x`/`y`는 변환 적용 원점(T·로컬 (0,0))이고
   * `width`/`height`는 로컬 크기다 (docs/ENGINE.md § 13.3).
   */
  rect: { x: number; y: number; width: number; height: number };
  /**
   * 유효 누적 회전 각도 (도, `[-180, 180)`). `undefined` = 회전 없음.
   * 회전 존재 시 rect는 `p_page = (x, y) + R(θ) · p_local` 쿼드로 그려진다.
   */
  rotation?: number;
  /**
   * 배경색 투명도 (0~1).
   * `1` 또는 `undefined`면 불투명, `0`이면 완전 투명, `0.5`면 반투명.
   * pdf-lib가 내부적으로 `ExtGState`(`ca` fill alpha)를 생성하여 적용한다.
   */
  opacity?: number;
  /**
   * 프레임 모서리 둥글기 (mm, 클램핑된 유효 값).
   * 생략되거나 4모서리가 모두 `0`이면 기존 직사각형 채움 경로(byte-identical)를
   * 사용하고, 하나라도 `> 0`이면 둥근 사각형(Cubic Bézier) 채움 경로를 사용한다.
   */
  borderRadius?: CornerRadiiMm;
  /**
   * 프레임 외곽 경계 형태. `'ellipse'`면 사각형/둥근 사각형 대신 타원
   * (Cubic Bézier) 채움 경로를 사용한다. `borderRadius`보다 우선한다.
   */
  shape?: 'ellipse';
  /**
   * 해소된 별색/프로세스 색상. 지정되면 원시 색상 오퍼레이터(`cs`/`scn`/`k`)를
   * 사용하고, `overprint`/`overprintMode`/반투명이면 통합 ExtGState(`gs`)를 감싼다.
   * 미지정이면 기존 CMYK 경로(byte-identical)를 따른다.
   */
  resolvedColor?: ResolvedPdfColor;
  /** 별색/DeviceN 색상 공간 등록을 위한 페이지 로컬 레지스트리. */
  colorRegistry?: PdfColorSpaceRegistry;
  /** 대상 PDF/X 프로파일. `'pdfx1a'` 지정 시 `opacity < 1` 투명도 출력을 거부한다. */
  profile?: PdfSpotProfile;
};

/**
 * 채움 투명도(`opacity < 1`)를 위한 `gs`(그래픽 상태) 오퍼레이터를 만든다.
 *
 * pdf-lib `drawRectangle`의 `opacity`와 동일하게 `ExtGState`의 `ca`(fill alpha)
 * 상수를 `page`의 리소스에 등록하고, 이를 선택하는 `setGraphicsState` 오퍼레이터를
 * 반환한다. `opacity`가 없거나 `1`(불투명)이면 `null`(오퍼레이터 불필요)을 반환한다.
 *
 * @param page - 대상 PDF 페이지
 * @param opacity - 채움 투명도 (0~1)
 * @returns `gs` 오퍼레이터 또는 `null`
 */
const buildFillOpacityOperator = (
  page: PDFPage,
  opacity: number | undefined,
  profile?: PdfSpotProfile,
): PDFOperator | null => buildOpacityGraphicsStateOperator(page, opacity, 1, profile);

/**
 * PDF 페이지에 반투명 배경색 사각형을 그린다.
 *
 * `rect`는 mm 단위의 프레임 위치/크기(`PrintPostDataRect`와 동일)이며,
 * 내부에서 pt 단위로 변환한다. PDF 좌표계는 좌하단 원점이므로 Y축을 뒤집는다.
 * `color`는 CMYK(0~255) → pdf-lib `cmyk()`로 변환하여 전달한다.
 * `opacity`는 pdf-lib `drawRectangle`의 `opacity` 파라미터에 직접 전달되며,
 * pdf-lib가 PDF `ExtGState`의 fill alpha(`ca`) 상수로 처리한다.
 *
 * `drawBorder`와 동일한 좌표 변환 로직을 사용하므로, 동일한 `rect`로
 * `drawBackground`를 먼저 호출하고 `drawBorder`를 이어 호출하면
 * 테두리 안쪽에 배경이 깔린다.
 *
 * `borderRadius`가 하나라도 `> 0`이면 둥근 사각형(Cubic Bézier) 벡터 경로로
 * 채우며, 회전·투명도를 동일하게 지원한다.
 *
 * `resolvedColor`가 별색(`separation`/`devicen`/`registration`)·`paper`이거나
 * `overprint`/`overprintMode`·반투명이면 pdf-lib `drawRectangle`을 거치지 않고
 * 원시 오퍼레이터(`q → gs → 색 → 경로 → f → Q`)로 채운다(pdf-lib이 색공간을
 * DeviceCMYK로 덮어쓰는 것을 방지).
 *
 * @param page - 배경을 그릴 PDF 페이지 (`pdf-lib` `PDFPage`)
 * @param config - {@link DrawBackgroundConfig}
 * @returns {void}
 *
 * @example
 * ```ts
 * // 50% 불투명한 마젠타 배경
 * drawBackground(page, {
 *   color: { c: 0, m: 255, y: 255, k: 0 },
 *   rect: { x: 100, y: 200, width: 300, height: 150 },
 *   opacity: 0.5,
 * });
 * ```
 */
export const drawBackground = (
  page: PDFPage,
  config: DrawBackgroundConfig,
): void => {
  const { height: pdfHeightPt } = page.getSize();

  const w = config.rect.width * MM_TO_PT;
  const h = config.rect.height * MM_TO_PT;
  const x = config.rect.x * MM_TO_PT;
  const y = pdfHeightPt - (config.rect.y * MM_TO_PT) - h;

  const rotationDeg = config.rotation;
  const rotated = rotationDeg !== undefined && Number.isFinite(rotationDeg) && Math.abs(rotationDeg) >= 1e-9;

  const radiiPt: PdfCornerRadiiPt = cornerRadiiMmToPt(config.borderRadius);
  const hasRadius =
    radiiPt.tl > 0 || radiiPt.tr > 0 || radiiPt.br > 0 || radiiPt.bl > 0;

  const effectiveProfile = config.profile ?? config.colorRegistry?.profile;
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

    const colorOps = emitFillColorOps(page, resolved, config.colorRegistry, {
      targetColorSpace: config.targetColorSpace,
      allowUnprofiledFallback: config.allowUnprofiledFallback,
    });
    if (colorOps === null) return;

    const gsOp = buildOverprintGraphicsStateOperator(page, {
      fillOpacity: config.opacity,
      strokeOpacity: 1,
      fillOverprint: isResolvedOverprint(resolved),
      overprintMode: getResolvedOverprintMode(resolved),
      explicitKnockout: resolved.kind !== 'paper' && resolved.overprint === false,
      ...(effectiveProfile !== undefined && { profile: effectiveProfile }),
    });

    const pathX = rotated ? 0 : x;
    const pathY = rotated ? 0 : y;
    const pathOps: PDFOperator[] =
      config.shape === 'ellipse'
        ? buildEllipsePdfPathOps(pathX, pathY, w, h)
        : !hasRadius
          ? [rectangle(pathX, pathY, w, h)]
          : buildRoundedRectPdfPathOps(
              pathX,
              pathY,
              w,
              h,
              rotated ? swapTopBottomRadii(radiiPt) : radiiPt,
            );

    page.pushOperators(
      pushGraphicsState(),
      ...(gsOp !== null ? [gsOp] : []),
      ...colorOps,
      ...(rotated
        ? [
            translate(x, pdfHeightPt - config.rect.y * MM_TO_PT),
            rotateDegrees(-rotationDeg),
            scale(1, -1),
          ]
        : []),
      ...pathOps,
      fill(),
      popGraphicsState(),
    );
    return;
  }

  const legacySourceColor =
    config.resolvedColor?.kind === 'cmyk'
      ? config.resolvedColor.cmyk
      : config.color;
  const color = toPdfTargetColor(legacySourceColor, config.targetColorSpace, { ...(config.allowUnprofiledFallback !== undefined && { allowUnprofiledFallback: config.allowUnprofiledFallback }) });

  if (config.shape === 'ellipse') {
    // 타원 채움 경로 — 회전 로컬 프레임은 둥근 경로와 동일하게
    // translate → rotate(−θ) → scale(1, −1) 후 로컬 (0,0)에서 그린다.
    // 타원은 180° 대칭이라 swapTopBottomRadii 불필요.
    const fillOpacity = buildFillOpacityOperator(page, config.opacity, effectiveProfile);
    page.pushOperators(
      pushGraphicsState(),
      ...(rotated
        ? [
            translate(x, pdfHeightPt - config.rect.y * MM_TO_PT),
            rotateDegrees(-rotationDeg),
            scale(1, -1),
          ]
        : []),
      setFillingColor(color),
      ...(fillOpacity !== null ? [fillOpacity] : []),
      ...buildEllipsePdfPathOps(rotated ? 0 : x, rotated ? 0 : y, w, h),
      fill(),
      popGraphicsState(),
    );
    return;
  }

  if (!hasRadius) {
    // 모서리 반경 없음 — 기존 직사각형 채움 경로 (byte-identical).
    if (rotated) {
      // 계약 (docs/ENGINE.md § 13.3): rect.x/y = T·로컬 (0,0) — 쿼드
      // `P, P+R(θ)(w,0), P+R(θ)(w,h), P+R(θ)(0,h)`. θ는 화면(y-down) 반시계 +
      // 부호이므로 PDF(y-up)에서는 −θ가 된다.
      // 로컬 rect는 화면 y-down 형태 (원점 (0,0) = 로컬 좌상단, y는 아래로 +)로
      // 기술되므로, 회전 뒤 scale(1, −1)로 로컬 프레임을 y 뒤집는다:
      //   화면 로컬 (px, py) → PDF 로컬 (px, −py) (§3.1 재구성 공식의 y 반전)
      // rect.x/y는 축정렬 사각형의 하단이 아니라 로컬 (0,0)의 P 좌표이므로
      // translate(x, H − y) — h를 빼지 않는다 (축정렬 경로와 이 점이 다르다).
      page.pushOperators(
        pushGraphicsState(),
        translate(x, pdfHeightPt - config.rect.y * MM_TO_PT),
        rotateDegrees(-rotationDeg),
        scale(1, -1),
      );
      page.drawRectangle({
        x: 0,
        y: 0,
        width: w,
        height: h,
        color,
        ...(config.opacity !== undefined && { opacity: config.opacity }),
      });
      page.pushOperators(popGraphicsState());
      return;
    }

    page.drawRectangle({
      x,
      y,
      width: w,
      height: h,
      color,
      ...(config.opacity !== undefined && { opacity: config.opacity }),
    });
    return;
  }

  // 둥근 모서리 채움 경로 (Cubic Bézier).
  const fillOpacity = buildFillOpacityOperator(page, config.opacity, effectiveProfile);
  const pathRadii = rotated ? swapTopBottomRadii(radiiPt) : radiiPt;
  const pathX = rotated ? 0 : x;
  const pathY = rotated ? 0 : y;

  page.pushOperators(
    pushGraphicsState(),
    ...(rotated
      ? [
          translate(x, pdfHeightPt - config.rect.y * MM_TO_PT),
          rotateDegrees(-rotationDeg),
          scale(1, -1),
        ]
      : []),
    setFillingColor(color),
    ...(fillOpacity !== null ? [fillOpacity] : []),
    ...buildRoundedRectPdfPathOps(pathX, pathY, w, h, pathRadii),
    fill(),
    popGraphicsState(),
  );
};
