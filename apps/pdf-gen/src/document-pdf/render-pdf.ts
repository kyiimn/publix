import fs from 'node:fs';
import { unlink } from 'node:fs/promises';
import path from 'node:path';
import { createLogger } from '@publix/core';
import { drawBorder, drawBackground, drawLine, drawTableBorderEdges, drawDiagonals, drawTextDecorations, drawColumnRules, buildOpacityGraphicsStateOperator } from '@publix/imaging';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFFont,
  PDFHexString,
  PDFName,
  PDFPage,
  PDFRef,
  cmyk,
  pushGraphicsState,
  popGraphicsState,
  translate,
  rotateDegrees,
  scale,
  skewDegrees,
  setLineWidth,
  setStrokingCmykColor,
  setTextRenderingMode,
  TextRenderingMode,
  moveTo,
  lineTo,
  closePath,
  clip,
  endPath,
  stroke,
} from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import type { PrintPostData, PrintPostDataChar, FrameData, ImageData, TextFrameData, TableCellData, TableData, FrameBorderStyle } from 'layout-element/engine';
import { resolveEffectiveCornerRadii, hasNonZeroCornerRadius, resolveLineStyle } from 'layout-element/engine';
import { overlayImageOnPdf } from '../lib/overlay-image.js';
import type { FontEntry } from './types.js';
import type { RealImageInfo } from './inline-images.js';
import type { PageCrossPageSnippet, PagePostData, ExtractedSpreadRecord } from './extract-post-data.js';
import { mergePdfs } from './merge-pdfs.js';
import { storage } from '../lib/storage.js';

const logger = createLogger('RenderPdf');

const MM_TO_PT = 72 / 25.4;
const DEFAULT_BORDER_STYLE: FrameBorderStyle = 'solid';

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
 */
export type PrintMarksOptions = {
  cropMarks?: boolean;
  bleedMarks?: boolean;
};

export type RenderPdfOptions = {
  pages: AsyncIterable<PagePostData | ExtractedSpreadRecord>;
  fonts: FontEntry[];
  realImages: Map<string, RealImageInfo>;
  outputDir: string;
  /**
   * 청크당 최대 면 수 — 초과 시 현재 청크를 파일로 저장·해제하고 새 pdf-lib
   * 문서로 교체하며, 마지막에 병합한다 (pdf-lib 최종 문서의 메모리 피크를
   * 청크 크기로 상한). 생략 시 {@link DEFAULT_RENDER_CHUNK_PAGES}.
   */
  chunkPages?: number;
  /** 인쇄 재단선·도련선 옵션 (생략 또는 모두 false이면 기존 출력과 byte-identical) */
  printMarks?: PrintMarksOptions;
  /** 상호 참조 등 페이지 간 /GoTo 링크 어노테이션 (생략 시 무작업) */
  linkAnnotations?: PdfLinkAnnotationSpec[];
  /** 자동 목차 기반 PDF 책갈피(Outlines) 트리 (생략 시 무작업) */
  outlines?: PdfOutlineNodeSpec[];
};

export type PdfOutlineNodeSpec = {
  title: string;
  pageIndex: number;
  children?: PdfOutlineNodeSpec[];
};

export type PdfLinkAnnotationSpec = {
  sourcePageIndex: number;
  rectMm: { x: number; y: number; width: number; height: number };
  targetPageIndex: number;
};

export type RenderPdfResult = {
  finalPdfPath: string;
};

type FontKey = string;
type FontCache = Map<FontKey, PDFFont>;

const buildFontKey = (family: string): FontKey => family;

/**
 * 합성 bold의 stroke 두께 계수 분모 (fontSizePt 대비).
 * weight 500 → 1/60, 600 → 1/40, 700 → 1/30, 800 → 1/24, 900 → 1/18.
 * weight가 커질수록 두꺼워지는 선형 매핑이다.
 */
const SYNTHETIC_BOLD_DENOMINATOR_PER_UNIT = 12000;

/**
 * 합성 italic의 기울기 각도 (도).
 * 브라우저 faux italic(oblique)의 약 14도 기울기를 근사한다.
 * pdf-lib `skewDegrees(xSkew, ySkew)`에서 가로 전단(이탤릭 기울임)은
 * 두 번째 인자(`ySkew`, `cm` 행렬의 `c` 성분)이므로 이 값을 그 자리에 넣는다.
 */
const SYNTHETIC_ITALIC_SKEW_DEGREES = 14;

/** 청크당 최대 면 수 기본값 — `PDF_RENDER_CHUNK_PAGES` 환경변수로 조정한다. */
const DEFAULT_RENDER_CHUNK_PAGES = 50;

const embedFonts = async (pdfDoc: PDFDocument, fonts: FontEntry[]): Promise<FontCache> => {
  const cache: FontCache = new Map();
  for (const entry of fonts) {
    const key = buildFontKey(entry.family);
    if (cache.has(key)) continue;
    const buffer = Buffer.from(entry.base64Data, 'base64');
    const font = await pdfDoc.embedFont(buffer, { subset: true });
    cache.set(key, font);
  }
  return cache;
};

const resolveFont = (cache: FontCache, fontFamily: string): PDFFont => {
  const exact = cache.get(buildFontKey(fontFamily));
  if (exact !== undefined) return exact;
  const fallback = cache.values().next();
  if (fallback.done === false) return fallback.value;
  throw new Error('No fonts embedded in PDF document');
};

const drawTextFrameChars = (
  page: ReturnType<PDFDocument['addPage']>,
  cache: FontCache,
  chars: PrintPostDataChar[],
  rotationDeg?: number,
  opacity?: number,
): void => {
  const gsOp = buildOpacityGraphicsStateOperator(page, opacity);
  if (gsOp) page.pushOperators(pushGraphicsState(), gsOp);
  try {
  const { height: pdfHeightPt } = page.getSize();
  // 계약 (docs/ENGINE.md § 13.3): 회전 존재 시 char rect 원점도 T·로컬이고
  // 글자 각도는 엔트리 rotation 상속 — θ는 화면(y-down) 반시계 + 이므로
  // PDF(y-up)에서는 −θ. pushGraphicsState → translate(원점) → rotate 로
  // 글자 프레임을 회전시키고 기존 오프셋 수학을 로컬 (0,0) 기준으로 그대로 쓴다.
  const rotated = rotationDeg !== undefined && Math.abs(rotationDeg) >= 1e-9;
  for (const c of chars) {
    const font = resolveFont(cache, c.fontFamily);
    const fontSizePt = c.fontSize * MM_TO_PT;
    const ascent = font.heightAtSize(fontSizePt, { descender: false });
    const color = cmyk(c.color.c / 255, c.color.m / 255, c.color.y / 255, c.color.k / 255);

    const xPt = c.rect.x * MM_TO_PT;
    const yTopPt = c.rect.y * MM_TO_PT;
    const yPt = pdfHeightPt - yTopPt - ascent;

    // 합성 bold: stroke 두께를 weight에 비례시킨 연속 표현 (400 미만은 원본 그대로)
    const strokePt = (c.fontWeight - 400) * (fontSizePt / SYNTHETIC_BOLD_DENOMINATOR_PER_UNIT);
    const isBold = strokePt > 0;
    const isItalic = c.fontStyle === 'italic';
    const hasWidthRatio = c.widthRatio !== 1;
    const outlinePt = c.outline * MM_TO_PT;
    const hasOutline = outlinePt > 0;

    if (rotated) {
      // 회전 + 인라인 스타일 조합 — cm 행렬 체인은 순서 의존적이므로
      // translate(원점) → rotate(−θ) 후 장평/이탤릭을 로컬 프레임에서 적용한다
      // (장평·전단은 글자 로컬 x축 기준 — 회전 뒤에 와야 글자와 함께 회전).
      // 글리프는 도형과 달리 y-반전 프레임을 쓰지 않는다: drawText의 y는
      // 베이스라인(PDF y-up, 위로 +) 규약이라 rotate(−θ) 로컬 프레임(+y = 화면
      // 위)이 그대로 PDF 규약과 일치한다. scale(1, −1)을 깔면 글자가 상하
      // 미러링된다. char rect.y = 로컬 글자 좌상단이므로 베이스라인은
      // 화면 로컬 y+ascent = PDF 로컬 y−ascent → drawText(0, −ascent).
      // 앵커는 rect.y의 P 좌표(H − y).
      page.pushOperators(
        pushGraphicsState(),
        translate(xPt, pdfHeightPt - yTopPt),
        rotateDegrees(-rotationDeg),
        ...hasWidthRatio ? [scale(c.widthRatio * 0.95, 1)] : [],
        ...isItalic ? [skewDegrees(0, SYNTHETIC_ITALIC_SKEW_DEGREES)] : [],
      );
      if (hasOutline) {
        // 외곽선 2패스 — 브라우저 -webkit-text-stroke와 동일한 레이어링.
        // stroke(Tr 1) 먼저, fill(Tr 0) 나중 — stroke의 안쪽 절반이 fill로 가려져
        // 바깥쪽 외곽선만 남는다 (무회전 경로와 동일 레이어링).
        page.pushOperators(
          setLineWidth(outlinePt),
          setStrokingCmykColor(c.outlineColor.c / 255, c.outlineColor.m / 255, c.outlineColor.y / 255, c.outlineColor.k / 255),
          setTextRenderingMode(TextRenderingMode.Outline),
        );
        page.drawText(c.char, { x: 0, y: -ascent, size: fontSizePt, font, color });
        page.pushOperators(setTextRenderingMode(TextRenderingMode.Fill));
        page.drawText(c.char, { x: 0, y: -ascent, size: fontSizePt, font, color });
      } else if (isBold) {
        // 합성 bold — Tr 2 단일 패스 (무회전 경로와 동일).
        page.pushOperators(
          setLineWidth(strokePt),
          setStrokingCmykColor(c.color.c / 255, c.color.m / 255, c.color.y / 255, c.color.k / 255),
          setTextRenderingMode(TextRenderingMode.FillAndOutline),
        );
        page.drawText(c.char, { x: 0, y: -ascent, size: fontSizePt, font, color });
      } else {
        page.drawText(c.char, { x: 0, y: -ascent, size: fontSizePt, font, color });
      }
      page.pushOperators(popGraphicsState());
      continue;
    }

    if (hasWidthRatio || isBold || isItalic || hasOutline) {
      page.pushOperators(
        pushGraphicsState(),
        translate(xPt, yPt),
        ...hasWidthRatio ? [scale(c.widthRatio * 0.95, 1)] : [],
        // 이탤릭 기울임 = 가로 전단 → pdf-lib skewDegrees의 두 번째 인자(ySkew) 사용.
        // (첫 번째 인자 xSkew는 cm 행렬의 b 성분 = 세로 전단이므로 쓰지 않는다.)
        ...isItalic ? [skewDegrees(0, SYNTHETIC_ITALIC_SKEW_DEGREES)] : [],
      );
      if (hasOutline) {
        // 외곽선 2패스 — 브라우저 -webkit-text-stroke와 동일한 레이어링.
        // PDF Tr 2(FillAndStroke)는 stroke를 fill 위에 페인트하여 두꺼운 외곽선이
        // 글자 내부를 통째로 덮는다. stroke(Tr 1)를 먼저 그리고 fill(Tr 0)을
        // 나중에 올리면 stroke의 안쪽 절반이 fill로 가려져 바깥쪽 외곽선만 남는다.
        // stroke는 글리프 외곽선 중심 기준이므로 가시 두께는 outlinePt의 절반이다
        // (브라우저 -webkit-text-stroke와 동일한 기하).
        page.pushOperators(
          setLineWidth(outlinePt),
          setStrokingCmykColor(c.outlineColor.c / 255, c.outlineColor.m / 255, c.outlineColor.y / 255, c.outlineColor.k / 255),
          setTextRenderingMode(TextRenderingMode.Outline),
        );
        page.drawText(c.char, { x: 0, y: 0, size: fontSizePt, font, color });
        page.pushOperators(setTextRenderingMode(TextRenderingMode.Fill));
        page.drawText(c.char, { x: 0, y: 0, size: fontSizePt, font, color });
      } else if (isBold) {
        // 합성 bold — stroke와 fill이 같은 색이므로 Tr 2 단일 패스로 충분하다.
        // (외곽선과 병용 시에는 외곽선이 우선한다.)
        page.pushOperators(
          setLineWidth(strokePt),
          setStrokingCmykColor(c.color.c / 255, c.color.m / 255, c.color.y / 255, c.color.k / 255),
          setTextRenderingMode(TextRenderingMode.FillAndOutline),
        );
        page.drawText(c.char, { x: 0, y: 0, size: fontSizePt, font, color });
      } else {
        page.drawText(c.char, { x: 0, y: 0, size: fontSizePt, font, color });
      }
      page.pushOperators(popGraphicsState());
    } else {
      page.drawText(c.char, {
        x: xPt,
        y: yPt,
        size: fontSizePt,
        font,
        color,
      });
    }
  }
  } finally {
    if (gsOp) page.pushOperators(popGraphicsState());
  }
};

/**
 * 청크 PDF 문서를 생성한다 — 면 수가 `chunkPages`에 도달하면 저장·해제하고
 * 이 함수로 새로 만든다. pdf-lib은 문서 전체를 힙에 유지하므로, 청크 교체가
 * pdf-lib 측 메모리 피크의 유일한 상한 수단이다.
 *
 * @param fonts - 청크 문서에 임베드할 폰트 엔트리
 * @returns 폰트가 임베드된 새 PDFDocument와 폰트 캐시
 * @throws 폰트 임베딩 실패 시 pdf-lib 오류가 그대로 전파된다
 */
const createChunkDocument = async (fonts: FontEntry[]): Promise<{ pdfDoc: PDFDocument; fontCache: FontCache }> => {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);
  logger.log('Embedding fonts', { count: fonts.length });
  const fontCache = await embedFonts(pdfDoc, fonts);
  return { pdfDoc, fontCache };
};

type DrawPageContentOptions = {
  pdfDoc: PDFDocument;
  page: ReturnType<PDFDocument['addPage']>;
  postData: PrintPostData[];
  fontCache: FontCache;
  realImages: Map<string, RealImageInfo>;
  /** 이 면에 그릴 걸침 프레임 스니펫 (§12) */
  snippets?: PageCrossPageSnippet[];
  /** bleed 좌측 오프셋 (mm) — 콘텐츠를 bleed 박스로 1회 평행이동 (bleed > 0일 때만) */
  oxMm?: number;
  /** bleed 상단 오프셋 (mm) — @see oxMm */
  oyMm?: number;
};

/**
 * 한 면의 printPostData를 PDF 페이지에 3패스로 그린다 — 배경(td/frame) →
 * 이미지 오버레이 → 테두리·대각선·텍스트. 렌더 순서 계약(테이블 보더 위에
 * td 배경이 덮이지 않도록 배경을 먼저)은 기존 인라인 구현을 그대로 유지한다.
 *
 * @param options - {@link DrawPageContentOptions}
 * @returns 없음
 * @throws 이미지 스니펫 합성 실패 시 그대로 전파된다
 */
const pushClipOperators = (
  page: PDFPage,
  clipRect: NonNullable<PrintPostData['clipRect']>,
  rotationDeg?: number,
): void => {
  const pageHeightPt = page.getHeight();
  const xPt = clipRect.x * MM_TO_PT;
  const yTopPt = clipRect.y * MM_TO_PT;
  const wPt = clipRect.width * MM_TO_PT;
  const hPt = clipRect.height * MM_TO_PT;
  const rotated = rotationDeg !== undefined && Math.abs(rotationDeg) >= 1e-9;
  if (rotated) {
    // Emit page-space polygon corners so the CTM remains identity for draw() helpers
    // that apply their own translate + rotateDegrees internally.
    const rad = (rotationDeg * Math.PI) / 180;
    const cosA = Math.cos(rad);
    const sinA = Math.sin(rad);
    const toPdfPt = (lxPt: number, lyPt: number): [number, number] => [
      xPt + lxPt * cosA - lyPt * sinA,
      pageHeightPt - (yTopPt + lxPt * sinA + lyPt * cosA),
    ];
    const [x0, y0] = toPdfPt(0, 0);
    const [x1, y1] = toPdfPt(wPt, 0);
    const [x2, y2] = toPdfPt(wPt, hPt);
    const [x3, y3] = toPdfPt(0, hPt);
    page.pushOperators(
      pushGraphicsState(),
      moveTo(x0, y0),
      lineTo(x1, y1),
      lineTo(x2, y2),
      lineTo(x3, y3),
      closePath(),
      clip(),
      endPath(),
    );
    return;
  }
  const yPt = pageHeightPt - yTopPt - hPt;
  page.pushOperators(
    pushGraphicsState(),
    moveTo(xPt, yPt),
    lineTo(xPt + wPt, yPt),
    lineTo(xPt + wPt, yPt + hPt),
    lineTo(xPt, yPt + hPt),
    closePath(),
    clip(),
    endPath(),
  );
};

const withItemClip = (
  page: PDFPage,
  clipRect: PrintPostData['clipRect'] | undefined,
  draw: () => void,
  rotationDeg?: number,
): void => {
  if (!clipRect) {
    draw();
    return;
  }
  pushClipOperators(page, clipRect, rotationDeg);
  try {
    draw();
  } finally {
    page.pushOperators(popGraphicsState());
  }
};

const withItemClipAsync = async (
  page: PDFPage,
  clipRect: PrintPostData['clipRect'] | undefined,
  draw: () => Promise<void>,
  rotationDeg?: number,
): Promise<void> => {
  if (!clipRect) {
    await draw();
    return;
  }
  pushClipOperators(page, clipRect, rotationDeg);
  try {
    await draw();
  } finally {
    page.pushOperators(popGraphicsState());
  }
};

const drawBackgroundItems = async (page: PDFPage, items: PrintPostData[]): Promise<void> => {
  for (const postItem of items) {
    const type = postItem.data.type;
    if (type === 'td') {
      const { backgroundColor, backgroundOpacity, opacity, rect, rotation, clipRect } = postItem as PrintPostData<TableCellData>;
      if (backgroundColor !== undefined) {
        const effectiveBgOpacity = (backgroundOpacity ?? 1) * (opacity ?? 1);
        withItemClip(page, clipRect, () => {
          drawBackground(page, {
            color: backgroundColor,
            rect,
            ...(effectiveBgOpacity < 1 && { opacity: effectiveBgOpacity }),
            ...(rotation !== undefined && { rotation }),
          });
        }, rotation);
      }
    } else if (type === 'frame') {
      const { data: frameData, rect, backgroundColor, backgroundOpacity, opacity, rotation, clipRect } = postItem as PrintPostData<FrameData>;
      if (backgroundColor !== undefined && frameData.shape !== 'line') {
        const effectiveBgOpacity = (backgroundOpacity ?? 1) * (opacity ?? 1);
        withItemClip(page, clipRect, () => {
          if (frameData.shape === 'ellipse') {
            drawBackground(page, {
              color: backgroundColor,
              rect,
              ...(effectiveBgOpacity < 1 && { opacity: effectiveBgOpacity }),
              ...(rotation !== undefined && { rotation }),
              shape: 'ellipse',
            });
          } else {
            const effectiveRadii = resolveEffectiveCornerRadii(frameData.borderRadius, rect.width, rect.height);
            drawBackground(page, {
              color: backgroundColor,
              rect,
              ...(effectiveBgOpacity < 1 && { opacity: effectiveBgOpacity }),
              ...(rotation !== undefined && { rotation }),
              ...(hasNonZeroCornerRadius(effectiveRadii) && { borderRadius: effectiveRadii }),
            });
          }
        }, rotation);
      }
    }
  }
};

const drawImageItems = async (
  pdfDoc: PDFDocument,
  page: PDFPage,
  items: PrintPostData[],
  realImages: Map<string, RealImageInfo>,
): Promise<void> => {
  for (const postItem of items) {
    if (postItem.data.type !== 'image') continue;
    const { data, rect, rotation, clipBorderRadius, clipShape, opacity, clipRect } = postItem as PrintPostData<ImageData>;
    if (data.id === undefined) continue;
    const realInfo = realImages.get(data.id);
    if (realInfo === undefined) continue;
    const absolutePath = storage.getPath(realInfo.storagePath);

    logger.debug('Overlay image (lib)', {
      id: data.id,
      imagePath: absolutePath,
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      imageRect: { x: data.x ?? 0, y: data.y ?? 0, width: data.width ?? 0, height: data.height ?? 0 },
    });

    const rawClipRot = rotation !== undefined ? rotation - (data.rotation ?? 0) : undefined;
    const clipRotation = rawClipRot !== undefined && Math.abs(rawClipRot) > 1e-6 ? rawClipRot : undefined;
    await withItemClipAsync(page, clipRect, async () => {
      await overlayImageOnPdf({
        mainPdfDoc: pdfDoc,
        targetPage: page,
        imagePath: absolutePath,
        rect,
        image: {
          x: data.x ?? 0,
          y: data.y ?? 0,
          width: data.width ?? 0,
          height: data.height ?? 0,
          ...(data.flipX && { flipX: true }),
          ...(data.flipY && { flipY: true }),
          ...(data.rotation !== undefined && data.rotation !== 0 && { rotation: data.rotation }),
        },
        ...(rotation !== undefined && { rotation }),
        ...(clipBorderRadius !== undefined && { clipBorderRadius }),
        ...(clipShape !== undefined && { clipShape }),
        ...(opacity !== undefined && { opacity }),
        skipPathExtraction: realInfo.skipPathExtraction,
      });
    }, clipRotation);
  }
};

const drawBorderTextItems = async (
  page: PDFPage,
  fontCache: FontCache,
  items: PrintPostData[],
): Promise<void> => {
  for (const postItem of items) {
    const type = postItem.data.type;
    if (type === 'table') {
      const tablePost = postItem as PrintPostData<TableData>;
      const { borderEdges, tableRowCount, tableColCount, rotation, opacity, clipRect } = tablePost;
      if (borderEdges !== undefined && borderEdges.length > 0) {
        withItemClip(page, clipRect, () => {
          drawTableBorderEdges(page, {
            edges: borderEdges,
            rowCount: tableRowCount ?? 0,
            colCount: tableColCount ?? 0,
            ...(rotation !== undefined && { rotation }),
            ...(opacity !== undefined && { opacity }),
          });
        }, rotation);
      }
    } else if (type === 'td') {
      const { diagonals, opacity, rotation, clipRect } = postItem as PrintPostData<TableCellData>;
      if (diagonals !== undefined && diagonals.length > 0) {
        withItemClip(page, clipRect, () => {
          drawDiagonals(page, { diagonals, ...(opacity !== undefined && { opacity }) });
        }, rotation);
      }
    } else if (type === 'text-frame') {
      const { chars, decorations, columnRules, footnoteRules, rotation, opacity, clipRect } = postItem as PrintPostData<TextFrameData>;
      withItemClip(page, clipRect, () => {
        if (chars !== undefined && chars.length > 0) {
          drawTextFrameChars(page, fontCache, chars, rotation, opacity);
        }
        if (decorations !== undefined && decorations.length > 0) {
          drawTextDecorations(page, { decorations, ...(rotation !== undefined && { rotation }), ...(opacity !== undefined && { opacity }) });
        }
        if (columnRules !== undefined && columnRules.length > 0) {
          drawColumnRules(page, { rules: columnRules, ...(rotation !== undefined && { rotation }), ...(opacity !== undefined && { opacity }) });
        }
        if (footnoteRules !== undefined && footnoteRules.length > 0) {
          drawColumnRules(page, { rules: footnoteRules, ...(rotation !== undefined && { rotation }), ...(opacity !== undefined && { opacity }) });
        }
      }, rotation);
    } else if (type === 'frame') {
      const { data, rect, color, rotation, opacity, clipRect } = postItem as PrintPostData<FrameData>;
      if (data.shape === 'line') {
        if (color !== undefined) {
          const resolved = resolveLineStyle(data.lineStyle);
          withItemClip(page, clipRect, () => {
            drawLine(page, {
              rect,
              color,
              strokeWidth: resolved.strokeWidth,
              strokeStyle: resolved.strokeStyle,
              lineCap: resolved.lineCap,
              startArrow: resolved.startArrow,
              endArrow: resolved.endArrow,
              arrowScale: resolved.arrowScale,
              ...(rotation !== undefined && { rotation }),
              ...(opacity !== undefined && { opacity }),
            });
          }, rotation);
        }
        continue;
      }
      const hasBorder = color !== undefined
        && (data.borderTopWidth || data.borderBottomWidth || data.borderLeftWidth || data.borderRightWidth);
      if (hasBorder) {
        const width = {
          top: data.borderTopWidth ?? 0,
          right: data.borderRightWidth ?? 0,
          bottom: data.borderBottomWidth ?? 0,
          left: data.borderLeftWidth ?? 0,
        };
        withItemClip(page, clipRect, () => {
          if (data.shape === 'ellipse') {
            // 타원 테두리는 균일 두께 단일 스트로크 — drawBorder가 4면 최댓값으로 균일화한다.
            drawBorder(page, {
              color,
              rect,
              ...(rotation !== undefined && { rotation }),
              ...(opacity !== undefined && { opacity }),
              shape: 'ellipse',
              style: data.borderStyle ?? DEFAULT_BORDER_STYLE,
              width,
            });
          } else {
            const effectiveRadii = resolveEffectiveCornerRadii(data.borderRadius, rect.width, rect.height);
            drawBorder(page, {
              color,
              rect,
              ...(rotation !== undefined && { rotation }),
              ...(opacity !== undefined && { opacity }),
              ...(hasNonZeroCornerRadius(effectiveRadii) && { borderRadius: effectiveRadii }),
              style: data.borderStyle ?? DEFAULT_BORDER_STYLE,
              width,
            });
          }
        }, rotation);
      }
    }
  }
};

/**
 * 메인 아이템 3패스 — 스니펫이 없을 때의 기존 경로(byte-identical)를 유지한다.
 */
const drawItemsPasses = async (options: DrawPageContentOptions): Promise<void> => {
  const { pdfDoc, page, postData, fontCache, realImages } = options;
  await drawBackgroundItems(page, postData);
  await drawImageItems(pdfDoc, page, postData, realImages);
  await drawBorderTextItems(page, fontCache, postData);
};

type DrawUnit = {
  z: number;
  snippet: PageCrossPageSnippet | null;
  items: PrintPostData[];
};

/**
 * 메인 아이템(상위 프레임 zIndex로 주석)과 스니펫을 z 오름차순으로 안정 병합한다.
 *
 * postData는 엔진이 이미 z 오름차순으로 방출하므로, 각 아이템에 "직전 최상위
 * `frame` 아이템의 zIndex"를 주석하고 스니펫(zIndex)을 끼워 넣는다. 표 셀의
 * 중첩 `frame` 아이템(`td`/`tr`/`table` 직후)은 주석을 갱신하지 않아 표 전체가
 * 소유 프레임의 z를 유지한다.
 */
export const buildDrawUnits = (postData: PrintPostData[], snippets: PageCrossPageSnippet[]): DrawUnit[] => {
  let z = 0;
  let lastType: string | null = null;
  const pageUnits: DrawUnit[] = postData.map((item) => {
    const type = item.data.type;
    if (type === 'frame' && lastType !== 'td' && lastType !== 'tr' && lastType !== 'table') {
      z = (item.data as { zIndex?: number }).zIndex ?? 0;
    }
    lastType = type;
    return { z, snippet: null, items: [item] };
  });
  const snippetUnits: DrawUnit[] = snippets.map((snip) => ({ z: snip.zIndex, snippet: snip, items: snip.items }));
  return [...pageUnits, ...snippetUnits].sort((a, b) => a.z - b.z);
};

/**
 * 한 면을 그린다 — 메인 아이템과 걸침 스니펫을 z 순서로 병합해 3패스를 그린다.
 *
 * 3패스(배경 → 이미지 → 테두리/텍스트)의 전역 레이어링을 유지하면서, 각 패스
 * 내부에서는 z 오름차순으로 그려 D-12(z 순서) 패리티를 지킨다. 스니펫은 소유 면
 * 로컬 아이템을 이 면 로컬로 평행이동하고 물리 페이지 경계로 클립한다.
 *
 * @param options - {@link DrawPageContentOptions}
 * @returns 없음
 */
const drawPageContent = async (options: DrawPageContentOptions): Promise<void> => {
  const snippets = options.snippets;
  const ox = options.oxMm ?? 0;
  const oy = options.oyMm ?? 0;
  const hasOffset = ox !== 0 || oy !== 0;
  // bleed·스니펫 모두 없으면 기존 직접 그리기 경로 (byte-identical, T8).
  if ((!snippets || snippets.length === 0) && !hasOffset) {
    await drawItemsPasses(options);
    return;
  }
  const { pdfDoc, page, fontCache, realImages } = options;
  const units = buildDrawUnits(options.postData, snippets ?? []);
  const withOffset = async (
    snippet: PageCrossPageSnippet | null,
    draw: () => Promise<void>,
  ): Promise<void> => {
    if (snippet) {
      // clip을 **장치 공간**에서 먼저 걸고, 이후 translate로 콘텐츠를 평행이동한다.
      // 순서를 바꿔 translate 뒤에 clip을 걸면, clip 경로가 이동된 공간에서 평가되어
      // deltaX ≠ 0(건넌 면)일 때 장치 좌표 (deltaX, 0)-(deltaX+pageW, pageH)로
      // 어긋나 걸침 콘텐츠가 페이지 밖으로 클리핑된다 (B-45).
      // clip은 page.getWidth()/getHeight()(= bleed 박스)를 그대로 쓰므로 박스 확장만으로
      // bleed까지 잘리는 위치가 된다 (T5). translate에만 bleed 오프셋을 합성한다.
      page.pushOperators(
        pushGraphicsState(),
        moveTo(0, 0),
        lineTo(page.getWidth(), 0),
        lineTo(page.getWidth(), page.getHeight()),
        lineTo(0, page.getHeight()),
        closePath(),
        clip(),
        endPath(),
        translate((snippet.deltaXMm + ox) * MM_TO_PT, -(snippet.deltaYMm + oy) * MM_TO_PT),
      );
    } else if (hasOffset) {
      // 메인 아이템: bleed 박스로 콘텐츠를 1회 평행이동한다 (T4).
      page.pushOperators(pushGraphicsState(), translate(ox * MM_TO_PT, -oy * MM_TO_PT));
    }
    await draw();
    if (snippet || hasOffset) page.pushOperators(popGraphicsState());
  };
  for (const unit of units) await withOffset(unit.snippet, () => drawBackgroundItems(page, unit.items));
  for (const unit of units) await withOffset(unit.snippet, () => drawImageItems(pdfDoc, page, unit.items, realImages));
  for (const unit of units) await withOffset(unit.snippet, () => drawBorderTextItems(page, fontCache, unit.items));
};

/**
 * spreads 모드의 한 행을 그린다 (§6.2·§6.4).
 *
 * 행 내 페이지들의 `buildDrawUnits` 결과를 행 순서로 이어 붙이고 스니펫
 * 유닛(소유 면 복사본 1개)을 더해 안정 정렬한다 — z는 `renderZIndex` 규칙
 * 그대로, 동률은 "페이지 순 → 프레임 순"(= DOM 순서). 내부 경계는 자르지
 * 않으므로 명시적 클립을 하지 않는다(MediaBox가 행 바깥을 자른다). 각 유닛은
 * 행 로컬 X(origin/snippet delta) + 행 bleed 좌측 오프셋으로 1회 평행이동한다.
 *
 * @param options - {@link DrawPageContentOptions} + spread 행 레코드
 * @returns 없음
 * @throws 이미지 합성 실패 시 그대로 전파된다
 */
const drawSpreadContent = async (
  options: DrawPageContentOptions & { spread: ExtractedSpreadRecord },
): Promise<void> => {
  const { pdfDoc, page, fontCache, realImages, spread } = options;
  const ox = options.oxMm ?? spread.bleedMm.left;
  const oy = options.oyMm ?? spread.bleedMm.top;

  // 페이지별 buildDrawUnits를 호출한 뒤 행 순서로 이어 붙인다(원본 postData를
  // 미리 concat하면 lastType 캐리가 페이지 경계를 넘어 오염된다 — §6.2).
  const units: Array<{ z: number; xOffsetMm: number; items: PrintPostData[] }> = [];
  for (const p of spread.pages) {
    for (const u of buildDrawUnits(p.postData, [])) {
      units.push({ z: u.z, xOffsetMm: p.originXMm, items: u.items });
    }
  }
  for (const snip of spread.crossPageSnippets) {
    units.push({ z: snip.zIndex, xOffsetMm: snip.deltaXMm, items: snip.items });
  }
  units.sort((a, b) => a.z - b.z);

  const withTranslate = async (
    unit: (typeof units)[number],
    draw: () => Promise<void>,
  ): Promise<void> => {
    page.pushOperators(
      pushGraphicsState(),
      translate((unit.xOffsetMm + ox) * MM_TO_PT, -oy * MM_TO_PT),
    );
    await draw();
    page.pushOperators(popGraphicsState());
  };
  for (const unit of units) await withTranslate(unit, () => drawBackgroundItems(page, unit.items));
  for (const unit of units) await withTranslate(unit, () => drawImageItems(pdfDoc, page, unit.items, realImages));
  for (const unit of units) await withTranslate(unit, () => drawBorderTextItems(page, fontCache, unit.items));
};

type DrawPrintMarksParams = {
  page: PDFPage;
  widthMm: number;
  heightMm: number;
  bleedMm: { left: number; top: number; right: number; bottom: number };
  markMarginPt: number;
  cropMarks: boolean;
  bleedMarks: boolean;
  /** spreads 모드에서 행 내부 슬롯 경계 X 좌표 목록 (행 TrimBox 좌측 기준 mm, 첫 슬롯 0 제외) */
  internalSeamXMmList?: number[];
};

const drawPrintMarks = (params: DrawPrintMarksParams): void => {
  const {
    page,
    widthMm,
    heightMm,
    bleedMm,
    markMarginPt,
    cropMarks,
    bleedMarks,
    internalSeamXMmList,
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

  page.pushOperators(
    pushGraphicsState(),
    setLineWidth(PRINT_MARK_LINE_WIDTH_PT),
    setStrokingCmykColor(1, 1, 1, 1),
    ...pathOps,
    stroke(),
    popGraphicsState(),
  );
};

/**
 * 페이지 스트림을 청크 단위로 소비해 CMYK press PDF를 만든다.
 *
 * 한 면씩 소유진다(이전 면의 postData는 즉시 GC) — `chunkPages`면마다 현재
 * pdf-lib 문서를 청크 파일로 저장·해제하고 새 문서로 교체한다. 저장된 청크들은
 * 마지막에 **순수 Node xref 결합**(merge-pdfs.ts — 스트림 무가공 통합)으로
 * 합쳐진다. **청크가 1개뿐이면 병합을 거치지 않고 그 파일을 그대로 최종
 * 산출물로 쓴다** — 오늘의 단일 면 생산 문서는 종전과 완전히 동일한
 * 경로·결과를 유지한다.
 *
 * @param options - {@link RenderPdfOptions}
 * @returns 최종 PDF 파일 경로 ({@link RenderPdfResult})
 * @throws 이미지 합성·저장·병합 실패 시 그대로 전파된다
 *
 * @example
 * ```ts
 * const result = await renderPdf({ pages, fonts, realImages, outputDir });
 * // result.finalPdfPath — 청크가 2개 이상이면 xref 결합 산출물
 * ```
 */
export const applyPdfOutlines = (
  pdfDoc: PDFDocument,
  outlines: readonly PdfOutlineNodeSpec[],
): void => {
  if (outlines.length === 0) return;
  const pages = pdfDoc.getPages();
  const rootRef = pdfDoc.context.nextRef();

  const buildLevel = (
    nodes: readonly PdfOutlineNodeSpec[],
    parentRef: PDFRef,
  ): { firstRef: PDFRef; lastRef: PDFRef; visibleCount: number } | null => {
    const valid = nodes.filter((n) => pages[n.pageIndex] !== undefined);
    if (valid.length === 0) return null;

    const refs = valid.map(() => pdfDoc.context.nextRef());
    const firstRef = refs[0];
    const lastRef = refs[refs.length - 1];
    if (firstRef === undefined || lastRef === undefined) return null;
    let visibleCount = valid.length;

    for (let i = 0; i < valid.length; i++) {
      const node = valid[i];
      const ref = refs[i];
      if (node === undefined || ref === undefined) continue;
      const page = pages[node.pageIndex];
      if (page === undefined) continue;
      const itemDict = PDFDict.withContext(pdfDoc.context);
      itemDict.set(PDFName.of('Title'), PDFHexString.fromText(node.title));
      itemDict.set(PDFName.of('Parent'), parentRef);
      itemDict.set(
        PDFName.of('Dest'),
        pdfDoc.context.obj([page.ref, PDFName.of('XYZ'), null, null, null]),
      );
      const prevRef = i > 0 ? refs[i - 1] : undefined;
      const nextRef = i < valid.length - 1 ? refs[i + 1] : undefined;
      if (prevRef !== undefined) itemDict.set(PDFName.of('Prev'), prevRef);
      if (nextRef !== undefined) itemDict.set(PDFName.of('Next'), nextRef);

      if (node.children && node.children.length > 0) {
        const sub = buildLevel(node.children, ref);
        if (sub) {
          itemDict.set(PDFName.of('First'), sub.firstRef);
          itemDict.set(PDFName.of('Last'), sub.lastRef);
          itemDict.set(PDFName.of('Count'), pdfDoc.context.obj(sub.visibleCount));
          visibleCount += sub.visibleCount;
        }
      }
      pdfDoc.context.assign(ref, itemDict);
    }

    return {
      firstRef,
      lastRef,
      visibleCount,
    };
  };

  const rootLevel = buildLevel(outlines, rootRef);
  if (!rootLevel) return;

  const rootDict = PDFDict.withContext(pdfDoc.context);
  rootDict.set(PDFName.of('Type'), PDFName.of('Outlines'));
  rootDict.set(PDFName.of('First'), rootLevel.firstRef);
  rootDict.set(PDFName.of('Last'), rootLevel.lastRef);
  rootDict.set(PDFName.of('Count'), pdfDoc.context.obj(rootLevel.visibleCount));
  pdfDoc.context.assign(rootRef, rootDict);
  pdfDoc.catalog.set(PDFName.of('Outlines'), rootRef);
};

export const applyPdfLinkAnnotations = (
  pdfDoc: PDFDocument,
  links: readonly PdfLinkAnnotationSpec[],
  pageOffsetsMm?: ReadonlyMap<number, { oxMm: number; oyMm: number }>,
): void => {
  if (links.length === 0) return;
  const pages = pdfDoc.getPages();
  for (const link of links) {
    const srcPage = pages[link.sourcePageIndex];
    const dstPage = pages[link.targetPageIndex];
    if (!srcPage || !dstPage) continue;
    const offset = pageOffsetsMm?.get(link.sourcePageIndex);
    const ox = offset?.oxMm ?? 0;
    const oy = offset?.oyMm ?? 0;
    const pageH = srcPage.getHeight();
    const x1 = (link.rectMm.x + ox) * MM_TO_PT;
    const y2 = pageH - (link.rectMm.y + oy) * MM_TO_PT;
    const x2 = (link.rectMm.x + ox + link.rectMm.width) * MM_TO_PT;
    const y1 = pageH - (link.rectMm.y + oy + link.rectMm.height) * MM_TO_PT;
    const linkAnnot = pdfDoc.context.obj({
      Type: 'Annot',
      Subtype: 'Link',
      Rect: [x1, y1, x2, y2],
      Border: [0, 0, 0],
      A: {
        Type: 'Action',
        S: 'GoTo',
        D: [dstPage.ref, PDFName.of('XYZ'), null, null, null],
      },
    });
    const linkRef = pdfDoc.context.register(linkAnnot);
    const existing = srcPage.node.lookup(PDFName.of('Annots'));
    if (existing instanceof PDFArray) {
      existing.push(linkRef);
    } else {
      srcPage.node.set(PDFName.of('Annots'), pdfDoc.context.obj([linkRef]));
    }
  }
};

export const renderPdf = async (options: RenderPdfOptions): Promise<RenderPdfResult> => {
  const { pages, fonts, realImages, outputDir } = options;
  const chunkPages = options.chunkPages !== undefined && options.chunkPages > 0
    ? options.chunkPages
    : DEFAULT_RENDER_CHUNK_PAGES;

  fs.mkdirSync(outputDir, { recursive: true });

  let { pdfDoc, fontCache } = await createChunkDocument(fonts);
  const chunkPaths: string[] = [];
  let chunkPageIndex = 0;
  let totalPageIndex = 0;

  /**
   * 현재 청크 문서를 파일로 저장하고 청크 경로 목록에 추가한다.
   *
   * `useObjectStreams: false`는 **결합기 계약**이다 — mergePdfs의 순수 Node
   * xref 결합은 클래식 xref 테이블·전 객체 최상위(gen 0) 형식의 청크만
   * 받는다 (객체 스트림/xref 스트림 거부).
   *
   * @returns 없음
   * @throws pdf-lib 저장 실패 시 그대로 전파된다
   */
  const pageOffsetsMm = new Map<number, { oxMm: number; oyMm: number }>();

  const flushChunk = async (): Promise<void> => {
    const chunkPath = path.join(outputDir, `step4-chunk-${chunkPaths.length}.pdf`);
    const pdfBytes = await pdfDoc.save({ useObjectStreams: false });
    fs.writeFileSync(chunkPath, pdfBytes);
    chunkPaths.push(chunkPath);
  };

  // 페이지 스트림을 한 면씩 소비한다 — 이전 면의 postData는 이터레이션이
  // 넘어가는 즉시 참조가 끊겨 GC 대상이 된다 (동시 생존 = 현재 면 1개분).
  for await (const pageData of pages) {
    // 청크 가득 — 저장 후 새 pdf-lib 문서로 교체. 저장된 청크의 객체 그래프는
    // 즉시 GC 대상이 되어, pdf-lib 최종 문서의 피크가 청크 크기로 상한된다.
    if (chunkPageIndex >= chunkPages) {
      await flushChunk();
      ({ pdfDoc, fontCache } = await createChunkDocument(fonts));
      chunkPageIndex = 0;
    }
    const bleed = pageData.bleedMm;
    const hasBleed = bleed.left > 0 || bleed.top > 0 || bleed.right > 0 || bleed.bottom > 0;
    const wantCropMarks = options.printMarks?.cropMarks === true;
    const wantBleedMarks = options.printMarks?.bleedMarks === true && hasBleed;
    const hasPrintMarks = wantCropMarks || wantBleedMarks;

    const markMarginPt = hasPrintMarks ? PRINT_MARK_MARGIN_PT : 0;
    const markMarginMm = hasPrintMarks ? PRINT_MARK_MARGIN_MM : 0;

    const bleedBoxW = (pageData.widthMm + bleed.left + bleed.right) * MM_TO_PT;
    const bleedBoxH = (pageData.heightMm + bleed.top + bleed.bottom) * MM_TO_PT;
    const mediaBoxW = bleedBoxW + 2 * markMarginPt;
    const mediaBoxH = bleedBoxH + 2 * markMarginPt;

    const page = pdfDoc.addPage([mediaBoxW, mediaBoxH]);
    if (hasBleed || hasPrintMarks) {
      // PDF 박스 모델 (§1.1):
      // - 마크 비활성 시: MediaBox = BleedBox = trim + bleed, TrimBox = trim.
      // - 마크 활성 시: MediaBox = BleedBox + 사방 24pt 마크 여백, BleedBox = (24pt, 24pt, bleedBoxW, bleedBoxH),
      //   TrimBox = (24pt + bleed.left, 24pt + bleed.bottom, trimW, trimH).
      // - bleed 0이고 마크도 비활성이면 메타를 추가하지 않아 byte-identical을 유지한다 (T8).
      page.setTrimBox(
        markMarginPt + bleed.left * MM_TO_PT,
        markMarginPt + bleed.bottom * MM_TO_PT,
        pageData.widthMm * MM_TO_PT,
        pageData.heightMm * MM_TO_PT,
      );
      page.setBleedBox(markMarginPt, markMarginPt, bleedBoxW, bleedBoxH);
    }

    if (hasPrintMarks) {
      // 마크 여백(Slug 영역)으로 콘텐츠나 도련 객체가 삐져나오지 않도록 BleedBox로 클리핑한다.
      page.pushOperators(
        pushGraphicsState(),
        moveTo(markMarginPt, markMarginPt),
        lineTo(markMarginPt + bleedBoxW, markMarginPt),
        lineTo(markMarginPt + bleedBoxW, markMarginPt + bleedBoxH),
        lineTo(markMarginPt, markMarginPt + bleedBoxH),
        closePath(),
        clip(),
        endPath(),
      );
    }

    const hasContentOffset = hasBleed || hasPrintMarks;
    const oxMm = markMarginMm + bleed.left;
    const oyMm = markMarginMm + bleed.top;
    if (hasContentOffset) {
      pageOffsetsMm.set(totalPageIndex, { oxMm, oyMm });
    }

    if ('kind' in pageData) {
      // spreads: 행 1개 = PDF 페이지 1개 — 내부 경계 무클립(연속), 바깥에만 bleed.
      await drawSpreadContent({
        pdfDoc,
        page,
        postData: [],
        fontCache,
        realImages,
        spread: pageData,
        ...(hasContentOffset ? { oxMm, oyMm } : {}),
      });
    } else {
      await drawPageContent({
        pdfDoc,
        page,
        postData: pageData.postData,
        fontCache,
        realImages,
        ...(hasContentOffset ? { oxMm, oyMm } : {}),
        ...(pageData.crossPageSnippets !== undefined ? { snippets: pageData.crossPageSnippets } : {}),
      });
    }

    if (hasPrintMarks) {
      page.pushOperators(popGraphicsState());
      const internalSeamXMmList = 'kind' in pageData
        ? pageData.pages.slice(1).map((p) => p.originXMm)
        : undefined;
      drawPrintMarks({
        page,
        widthMm: pageData.widthMm,
        heightMm: pageData.heightMm,
        bleedMm: bleed,
        markMarginPt,
        cropMarks: wantCropMarks,
        bleedMarks: wantBleedMarks,
        ...(internalSeamXMmList !== undefined && { internalSeamXMmList }),
      });
    }
    chunkPageIndex++;
    totalPageIndex++;
  }
  const linkAnnotations = options.linkAnnotations;
  const outlines = options.outlines;
  const hasLinkAnnots = linkAnnotations !== undefined && linkAnnotations.length > 0;
  const hasOutlines = outlines !== undefined && outlines.length > 0;
  if (chunkPaths.length === 0) {
    if (linkAnnotations !== undefined && linkAnnotations.length > 0) {
      applyPdfLinkAnnotations(pdfDoc, linkAnnotations, pageOffsetsMm);
    }
    if (outlines !== undefined && outlines.length > 0) {
      applyPdfOutlines(pdfDoc, outlines);
    }
  }
  await flushChunk();

  const outputPath = path.join(outputDir, 'step4-final-lib.pdf');
  const [singleChunkPath] = chunkPaths;
  if (singleChunkPath !== undefined && chunkPaths.length === 1) {
    // 단일 청크 — 결합 없이 기존 산출물을 그대로 쓴다 (종전과 동일한 결과).
    fs.renameSync(singleChunkPath, outputPath);
  } else {
    // 다중 청크 — 순수 Node xref 결합으로 합친 후 청크 임시 파일을 정리한다.
    await mergePdfs({ inputPaths: chunkPaths, outputPath });
    await Promise.all(chunkPaths.map((chunkPath) =>
      unlink(chunkPath).catch((err: Error) => {
        logger.warn('Failed to remove PDF chunk file', { chunkPath, error: err.message });
      }),
    ));
    if (hasLinkAnnots || hasOutlines) {
      const mergedBytes = fs.readFileSync(outputPath);
      const mergedDoc = await PDFDocument.load(mergedBytes);
      if (linkAnnotations !== undefined && linkAnnotations.length > 0) {
        applyPdfLinkAnnotations(mergedDoc, linkAnnotations, pageOffsetsMm);
      }
      if (outlines !== undefined && outlines.length > 0) {
        applyPdfOutlines(mergedDoc, outlines);
      }
      const updatedBytes = await mergedDoc.save({ useObjectStreams: false });
      fs.writeFileSync(outputPath, updatedBytes);
    }
  }

  logger.log('pdf-lib PDF saved', { path: outputPath, pages: totalPageIndex, chunks: chunkPaths.length });

  return { finalPdfPath: outputPath };
};