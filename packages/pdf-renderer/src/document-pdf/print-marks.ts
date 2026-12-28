import {
  lineTo,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  setLineWidth,
  setStrokingCmykColor,
  setStrokingGrayscaleColor,
  setStrokingRgbColor,
  stroke,
  type PDFPage,
} from 'pdf-lib';
import {
  createPdfColorSpaceRegistry,
  emitStrokeColorOps,
  type PdfColorSpaceRegistry,
  type PdfColorTargetSpace,
} from '@publix/imaging';

/** mm → pt 변환 계수 — 인쇄 마크·박스 계산 공용. */
export const MM_TO_PT = 72 / 25.4;

/** 인쇄 마크(재단선·도련선) 선 두께 (pt) — 산업 표준 헤어라인 0.25pt (≈ 0.088mm) */
export const PRINT_MARK_LINE_WIDTH_PT = 0.25;

/** BleedBox 외곽 경계로부터 마크 시작점까지의 이격 거리 (pt) — InDesign 표준 6pt (≈ 2.117mm) */
export const PRINT_MARK_OFFSET_PT = 6;

/** 인쇄 마크 선분 길이 (pt) — 표준 15pt (≈ 5.292mm) */
export const PRINT_MARK_LENGTH_PT = 15;

/** 인쇄 마크 끝점으로부터 MediaBox 외곽까지의 여유 패딩 (pt) — 3pt (≈ 1.058mm) */
export const PRINT_MARK_OUTER_PADDING_PT = 3;

/** 마크 활성화 시 BleedBox 바깥 상·하·좌·우 각 변에 추가되는 여백 (pt) — 6 + 15 + 3 = 24pt (≈ 8.467mm) */
export const PRINT_MARK_MARGIN_PT =
  PRINT_MARK_OFFSET_PT + PRINT_MARK_LENGTH_PT + PRINT_MARK_OUTER_PADDING_PT;

/** 마크 여백의 mm 환산값 — 콘텐츠 평행이동(oxMm, oyMm) 합성용 */
export const PRINT_MARK_MARGIN_MM = PRINT_MARK_MARGIN_PT / MM_TO_PT;

/**
 * 인쇄 마크(재단선·도련선) 렌더링 옵션.
 *
 * @property cropMarks  - TrimBox 기준 재단선(Crop/Trim Marks) 표시 여부 (기본 false).
 *                        spreads 모드에서는 내부 페이지 경계(접지/분할선) 상·하 마크를 포함한다.
 * @property bleedMarks - BleedBox 기준 도련선(Bleed Marks) 표시 여부 (기본 false).
 *                        유효 bleed > 0인 변에 대해서만 그려지며, bleed === 0인 변은 생략된다.
 * @property useRegistrationColorSpace - 등록색(`/Separation /All`)으로 마크를 그릴지 여부 (기본 false).
 *                        true면 마크 선색을 `1 1 1 1 K` 대신 `/Separation /All` + `1 SCN`으로 방출한다.
 */
export type PrintMarksOptions = {
  cropMarks?: boolean;
  bleedMarks?: boolean;
  useRegistrationColorSpace?: boolean;
};

/**
 * 인쇄 마크 드로잉 파라미터 (내부 렌더러 계약).
 */
export type DrawPrintMarksParams = {
  page: PDFPage;
  widthMm: number;
  heightMm: number;
  bleedMm: { left: number; top: number; right: number; bottom: number };
  markMarginPt: number;
  cropMarks: boolean;
  bleedMarks: boolean;
  /** spreads 모드에서 행 내부 슬롯 경계 X 좌표 목록 (행 TrimBox 좌측 기준 mm, 첫 슬롯 0 제외) */
  internalSeamXMmList?: number[];
  /** Target OutputIntent colour space (default `'CMYK'`). */
  targetColorSpace?: PdfColorTargetSpace;
  /** 등록색(`/Separation /All`) 스트로크 사용 여부 (기본 false = 기존 CMYK/Gray/RGB 경로). */
  useRegistrationColorSpace?: boolean;
  /** 페이지의 색공간 레지스트리 — `/Separation /All` 간접 객체 재사용용. */
  colorRegistry?: PdfColorSpaceRegistry;
  /** Target PDF/X profile used when creating a fallback colour-space registry. */
  profile?: 'pdfx1a' | 'pdfx4';
};

/**
 * Reat/bleed 인쇄 마크를 페이지에 그린다.
 *
 * @param params - {@link DrawPrintMarksParams}
 * @returns 없음 — 대상 페이지에 연산자를 직접 push 한다.
 *
 * @example
 * ```ts
 * drawPrintMarks({ page, widthMm, heightMm, bleedMm, markMarginPt, cropMarks: true, bleedMarks: true });
 * ```
 */
export const drawPrintMarks = (params: DrawPrintMarksParams): void => {
  const {
    page,
    widthMm,
    heightMm,
    bleedMm,
    markMarginPt,
    cropMarks,
    bleedMarks,
    internalSeamXMmList,
    targetColorSpace,
    useRegistrationColorSpace,
    colorRegistry,
    profile,
  } = params;

  const trimW = widthMm * MM_TO_PT;
  const trimH = heightMm * MM_TO_PT;
  const bleedLeftPt = bleedMm.left * MM_TO_PT;
  const bleedRightPt = bleedMm.right * MM_TO_PT;
  const bleedTopPt = bleedMm.top * MM_TO_PT;
  const bleedBottomPt = bleedMm.bottom * MM_TO_PT;

  const bleedBoxW = trimW + bleedLeftPt + bleedRightPt;
  const bleedBoxH = trimH + bleedTopPt + bleedBottomPt;

  const bleedLeftX = markMarginPt;
  const bleedBottomY = markMarginPt;
  const bleedRightX = markMarginPt + bleedBoxW;
  const bleedTopY = markMarginPt + bleedBoxH;

  const trimLeftX = markMarginPt + bleedLeftPt;
  const trimBottomY = markMarginPt + bleedBottomPt;
  const trimRightX = trimLeftX + trimW;
  const trimTopY = trimBottomY + trimH;

  const leftMarkInnerX = bleedLeftX - PRINT_MARK_OFFSET_PT;
  const leftMarkOuterX = leftMarkInnerX - PRINT_MARK_LENGTH_PT;
  const rightMarkInnerX = bleedRightX + PRINT_MARK_OFFSET_PT;
  const rightMarkOuterX = rightMarkInnerX + PRINT_MARK_LENGTH_PT;

  const bottomMarkInnerY = bleedBottomY - PRINT_MARK_OFFSET_PT;
  const bottomMarkOuterY = bottomMarkInnerY - PRINT_MARK_LENGTH_PT;
  const topMarkInnerY = bleedTopY + PRINT_MARK_OFFSET_PT;
  const topMarkOuterY = topMarkInnerY + PRINT_MARK_LENGTH_PT;

  const segments: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];

  if (cropMarks) {
    // 4개 외곽 꼭짓점 수평 재단선 (y = trimBottomY, trimTopY)
    segments.push(
      { x1: leftMarkOuterX, y1: trimBottomY, x2: leftMarkInnerX, y2: trimBottomY },
      { x1: rightMarkInnerX, y1: trimBottomY, x2: rightMarkOuterX, y2: trimBottomY },
      { x1: leftMarkOuterX, y1: trimTopY, x2: leftMarkInnerX, y2: trimTopY },
      { x1: rightMarkInnerX, y1: trimTopY, x2: rightMarkOuterX, y2: trimTopY },
    );
    // 4개 외곽 꼭짓점 수직 재단선 (x = trimLeftX, trimRightX)
    segments.push(
      { x1: trimLeftX, y1: bottomMarkOuterY, x2: trimLeftX, y2: bottomMarkInnerY },
      { x1: trimRightX, y1: bottomMarkOuterY, x2: trimRightX, y2: bottomMarkInnerY },
      { x1: trimLeftX, y1: topMarkInnerY, x2: trimLeftX, y2: topMarkOuterY },
      { x1: trimRightX, y1: topMarkInnerY, x2: trimRightX, y2: topMarkOuterY },
    );
    // spreads 모드: 내부 페이지 경계(접지/재단선) 상·하 수직 마크
    if (internalSeamXMmList !== undefined) {
      for (const originXMm of internalSeamXMmList) {
        const seamX = trimLeftX + originXMm * MM_TO_PT;
        if (seamX > trimLeftX + 1e-6 && seamX < trimRightX - 1e-6) {
          segments.push(
            { x1: seamX, y1: bottomMarkOuterY, x2: seamX, y2: bottomMarkInnerY },
            { x1: seamX, y1: topMarkInnerY, x2: seamX, y2: topMarkOuterY },
          );
        }
      }
    }
  }

  if (bleedMarks) {
    if (bleedMm.bottom > 0) {
      segments.push(
        { x1: leftMarkOuterX, y1: bleedBottomY, x2: leftMarkInnerX, y2: bleedBottomY },
        { x1: rightMarkInnerX, y1: bleedBottomY, x2: rightMarkOuterX, y2: bleedBottomY },
      );
    }
    if (bleedMm.top > 0) {
      segments.push(
        { x1: leftMarkOuterX, y1: bleedTopY, x2: leftMarkInnerX, y2: bleedTopY },
        { x1: rightMarkInnerX, y1: bleedTopY, x2: rightMarkOuterX, y2: bleedTopY },
      );
    }
    if (bleedMm.left > 0) {
      segments.push(
        { x1: bleedLeftX, y1: bottomMarkOuterY, x2: bleedLeftX, y2: bottomMarkInnerY },
        { x1: bleedLeftX, y1: topMarkInnerY, x2: bleedLeftX, y2: topMarkOuterY },
      );
    }
    if (bleedMm.right > 0) {
      segments.push(
        { x1: bleedRightX, y1: bottomMarkOuterY, x2: bleedRightX, y2: bottomMarkInnerY },
        { x1: bleedRightX, y1: topMarkInnerY, x2: bleedRightX, y2: topMarkOuterY },
      );
    }
  }

  if (segments.length === 0) return;

  const pathOps = segments.flatMap((seg) => [
    moveTo(seg.x1, seg.y1),
    lineTo(seg.x2, seg.y2),
  ]);

  const markColorOps = useRegistrationColorSpace === true
    ? emitStrokeColorOps(
        page,
        { kind: 'registration', tint: 100 },
        colorRegistry ?? createPdfColorSpaceRegistry(page, profile !== undefined ? { profile } : undefined),
        { targetColorSpace },
      ) ?? []
    : [
        targetColorSpace === 'Gray'
          ? setStrokingGrayscaleColor(0)
          : targetColorSpace === 'RGB'
            ? setStrokingRgbColor(0, 0, 0)
            : setStrokingCmykColor(1, 1, 1, 1),
      ];
  page.pushOperators(
    pushGraphicsState(),
    setLineWidth(PRINT_MARK_LINE_WIDTH_PT),
    ...markColorOps,
    ...pathOps,
    stroke(),
    popGraphicsState(),
  );
};
