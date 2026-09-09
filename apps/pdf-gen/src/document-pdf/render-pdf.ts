import fs from 'node:fs';
import path from 'node:path';
import { createLogger } from '@paper-gen/core';
import { drawBorder, drawBackground, drawTableBorderEdges, drawDiagonals, drawTextDecorations } from '@paper-gen/imaging';
import { PDFDocument, PDFFont, cmyk, degrees } from 'pdf-lib';
import {
  pushGraphicsState,
  popGraphicsState,
  translate,
  scale,
  skewDegrees,
  setLineWidth,
  setStrokingCmykColor,
  setFillingCmykColor,
  setTextRenderingMode,
  TextRenderingMode,
} from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import type { PrintPostData, PrintPostDataChar, BoxData, ImageData, ParagraphData, TableCellData, TableData, BoxBorderStyle } from 'layout-element/engine';
import { overlayImageOnPdf } from '../lib/overlay-image.js';
import type { FontEntry } from './types.js';
import type { RealImageInfo } from './inline-images.js';
import { storage } from '../lib/storage.js';

const logger = createLogger('RenderPdf');

const MM_TO_PT = 72 / 25.4;
const DEFAULT_BORDER_STYLE: BoxBorderStyle = 'solid';

/**
 * paragraph 장식선(밑줄/취소선) 세그먼트 — `PrintPostData.decorations` 항목.
 * layout-element dist 타입 export에는 `PrintPostDecoration`이 노출되지 않아
 * `post-data.type.ts`와 동일한 구조를 로컬로 정의한다.
 */
type ParagraphDecoration = {
  kind: 'underline' | 'breakline';
  x: number;
  y: number;
  width: number;
  height: number;
  color: { c: number; m: number; y: number; k: number };
};

export type RenderPdfOptions = {
  widthMm: number;
  heightMm: number;
  postData: PrintPostData[];
  fonts: FontEntry[];
  realImages: Map<string, RealImageInfo>;
  outputDir: string;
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
 * 합성 italic의 xSkew 각도 (도).
 * 브라우저 faux italic(oblique)의 약 14도 기울기를 근사한다.
 */
const SYNTHETIC_ITALIC_SKEW_DEGREES = 14;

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

const drawParagraphChars = (
  page: ReturnType<PDFDocument['addPage']>,
  cache: FontCache,
  chars: PrintPostDataChar[],
): void => {
  const { height: pdfHeightPt } = page.getSize();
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
    // 외곽선(outline): 엔진이 mm 두께로 정규화한 값. 0보다 크면 -webkit-text-stroke와
    // 동일하게 글자 획 바깥쪽을 stroke한다 (FillAndOutline — stroke가 fill 반쪽만 덮음).
    const outlinePt = c.outline * MM_TO_PT;
    const hasOutline = outlinePt > 0;

    if (hasWidthRatio || isBold || isItalic || hasOutline) {
      page.pushOperators(
        pushGraphicsState(),
        translate(xPt, yPt),
        ...hasWidthRatio ? [scale(c.widthRatio * 0.95, 1)] : [],
        ...isItalic ? [skewDegrees(SYNTHETIC_ITALIC_SKEW_DEGREES, 0)] : [],
      );
      if (isBold) {
        page.pushOperators(
          setLineWidth(strokePt),
          setStrokingCmykColor(c.color.c / 255, c.color.m / 255, c.color.y / 255, c.color.k / 255),
          setTextRenderingMode(TextRenderingMode.FillAndOutline),
        );
      } else if (hasOutline) {
        page.pushOperators(
          setLineWidth(outlinePt),
          setStrokingCmykColor(c.outlineColor.c / 255, c.outlineColor.m / 255, c.outlineColor.y / 255, c.outlineColor.k / 255),
          setFillingCmykColor(c.color.c / 255, c.color.m / 255, c.color.y / 255, c.color.k / 255),
          setTextRenderingMode(TextRenderingMode.FillAndOutline),
        );
      }
      page.drawText(c.char, { x: 0, y: 0, size: fontSizePt, font, color });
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
};

/**
 * paragraph 장식선(밑줄/취소선) 세그먼트를 그린다.
 * `postData[i].decorations`는 엔진이 절대 mm 좌표 + CMYK로 제공한다.
 */
const drawParagraphDecorations = (
  page: ReturnType<PDFDocument['addPage']>,
  decorations: ParagraphDecoration[],
): void => {
  if (decorations.length > 0) {
    drawTextDecorations(page, { decorations });
  }
};

export const renderPdf = async (options: RenderPdfOptions): Promise<RenderPdfResult> => {
  const { widthMm, heightMm, postData, fonts, realImages, outputDir } = options;

  fs.mkdirSync(outputDir, { recursive: true });

  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);

  const page = pdfDoc.addPage([widthMm * MM_TO_PT, heightMm * MM_TO_PT]);

  logger.log('Embedding fonts', { count: fonts.length });
  const fontCache = await embedFonts(pdfDoc, fonts);

  // 배경(td, box)은 테두리/내용 아래에 깔려야 하므로 먼저 그린다.
  // postData는 table → TR → TD → box → paragraph/image 순서로 push되므로,
  // 단일 루프로 처리하면 table border 위에 td 배경이 덮이는 문제가 발생한다.
  for (const postItem of postData) {
    const type = postItem.data.type;

    if (type === 'td') {
      const { backgroundColor, backgroundOpacity, rect } = postItem as PrintPostData<TableCellData>;
      if (backgroundColor !== undefined) {
        drawBackground(page, {
          color: backgroundColor,
          rect,
          ...(backgroundOpacity !== undefined && { opacity: backgroundOpacity }),
        });
      }
    } else if (type === 'box') {
      const { data, rect, backgroundColor, backgroundOpacity } = postItem as PrintPostData<BoxData>;
      if (backgroundColor !== undefined) {
        drawBackground(page, {
          color: backgroundColor,
          rect,
          ...(backgroundOpacity !== undefined && { opacity: backgroundOpacity }),
        });
      }
    }
  }

  // 테두리(table border edges, box border) + 대각선(td) + 내용(paragraph, image)을 그린다.
  for (const postItem of postData) {
    const type = postItem.data.type;

    if (type === 'table') {
      const tablePost = postItem as PrintPostData<TableData>;
      const { borderEdges, tableRowCount, tableColCount } = tablePost;
      if (borderEdges !== undefined && borderEdges.length > 0) {
        drawTableBorderEdges(page, {
          edges: borderEdges,
          rowCount: tableRowCount ?? 0,
          colCount: tableColCount ?? 0,
        });
      }
    } else if (type === 'td') {
      const { diagonals } = postItem as PrintPostData<TableCellData>;
      if (diagonals !== undefined && diagonals.length > 0) {
        drawDiagonals(page, { diagonals });
      }
    } else if (type === 'paragraph') {
      const { chars, decorations } = postItem as PrintPostData<ParagraphData>;
      if (chars !== undefined && chars.length > 0) {
        drawParagraphChars(page, fontCache, chars);
      }
      drawParagraphDecorations(page, decorations ?? []);
    } else if (type === 'image') {
      const { data, rect } = postItem as PrintPostData<ImageData>;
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

      await overlayImageOnPdf({
        mainPdfDoc: pdfDoc,
        imagePath: absolutePath,
        rect,
        image: {
          x: data.x ?? 0,
          y: data.y ?? 0,
          width: data.width ?? 0,
          height: data.height ?? 0,
        },
        skipPathExtraction: realInfo.skipPathExtraction,
      });
    } else if (type === 'box') {
      const { data, rect, color } = postItem as PrintPostData<BoxData>;

      // 테두리 — borderColor(color)가 있고 두께가 0보다 큰 선분만 그린다.
      const hasBorder = color !== undefined
        && (data.borderTopWidth || data.borderBottomWidth || data.borderLeftWidth || data.borderRightWidth);
      if (hasBorder) {
        drawBorder(page, {
          color,
          rect,
          style: data.borderStyle ?? DEFAULT_BORDER_STYLE,
          width: {
            top: data.borderTopWidth ?? 0,
            right: data.borderRightWidth ?? 0,
            bottom: data.borderBottomWidth ?? 0,
            left: data.borderLeftWidth ?? 0,
          },
        });
      }
    }
  }

  const outputPath = path.join(outputDir, 'step4-final-lib.pdf');
  const pdfBytes = await pdfDoc.save();
  fs.writeFileSync(outputPath, pdfBytes);
  logger.log('pdf-lib PDF saved', { path: outputPath });

  return { finalPdfPath: outputPath };
};