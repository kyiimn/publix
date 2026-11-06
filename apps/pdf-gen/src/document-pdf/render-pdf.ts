import fs from 'node:fs';
import { unlink } from 'node:fs/promises';
import path from 'node:path';
import { createLogger } from '@publix/core';
import { drawBorder, drawBackground, drawTableBorderEdges, drawDiagonals, drawTextDecorations } from '@publix/imaging';
import {
  PDFDocument,
  PDFFont,
  type PDFEmbeddedPage,
  degrees,
  cmyk,
  pushGraphicsState,
  popGraphicsState,
  translate,
  rotateDegrees,
  scale,
  skewDegrees,
  setLineWidth,
  moveTo,
  lineTo,
  closePath,
  clip,
  endPath,
  setStrokingCmykColor,
  setTextRenderingMode,
  TextRenderingMode,
} from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import type { PrintPostData, PrintPostDataChar, FrameData, ImageData, TextFrameData, TableCellData, TableData, FrameBorderStyle } from 'layout-element/engine';
import { overlayImageOnPdf } from '../lib/overlay-image.js';
import type { FontEntry } from './types.js';
import type { RealImageInfo } from './inline-images.js';
import type { PagePostData, CrossPageSpanPostData } from './extract-post-data.js';
import { mergePdfs } from './merge-pdfs.js';
import { storage } from '../lib/storage.js';

const logger = createLogger('RenderPdf');

const MM_TO_PT = 72 / 25.4;
const DEFAULT_BORDER_STYLE: FrameBorderStyle = 'solid';

export type RenderPdfOptions = {
  pages: AsyncIterable<PagePostData>;
  fonts: FontEntry[];
  realImages: Map<string, RealImageInfo>;
  outputDir: string;
  /**
   * 청크당 최대 면 수 — 초과 시 현재 청크를 파일로 저장·해제하고 새 pdf-lib
   * 문서로 교체하며, 마지막에 병합한다 (pdf-lib 최종 문서의 메모리 피크를
   * 청크 크기로 상한). 생략 시 {@link DEFAULT_RENDER_CHUNK_PAGES}.
   */
  chunkPages?: number;
  /** 페이지 스트림과 같은 순서의 슬롯 번호 */
  pageNumbers?: number[];
  /** 걸침 스팬 스니펫 데이터 (§9 — 비걸침 문서는 빈 배열) */
  spans?: CrossPageSpanPostData[];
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
): void => {
  const { height: pdfHeightPt } = page.getSize();
  // 계약 (docs/FRAME_ROTATION.md §3.1): 회전 존재 시 char rect 원점도 T·로컬이고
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

/**
 * printPostData의 모든 좌표를 스니펫 로컬로 평행이동한다 (§9.2).
 *
 * 스팬 프레임의 printPostData는 소유 면 로컬 좌표이므로, 스니펫 페이지
 * (0,0)=렌더 사각형 좌상단 기준으로 맞추려면 `xMm`/`yMm`을 뺀다.
 *
 * @param items - 원본 printPostData
 * @param dx - 소유 면 로컬 X 원점 (mm)
 * @param dy - 소유 면 로컬 Y 원점 (mm)
 * @returns 평행이동된 사본 (chars/decorations/borderEdges/diagonals 포함)
 * @throws 없음
 *
 * @example
 * ```ts
 * translatePostData(span.postData, span.xMm, span.yMm);
 * ```
 */
const translatePostData = (
  items: PrintPostData[],
  dx: number,
  dy: number,
  stripRotation = false,
): PrintPostData[] =>
  items.map((item) => {
    const next: PrintPostData = {
      ...item,
      rect: { ...item.rect, x: item.rect.x - dx, y: item.rect.y - dy },
      ...(item.chars !== undefined
        ? { chars: item.chars.map((c) => ({ ...c, rect: { ...c.rect, x: c.rect.x - dx, y: c.rect.y - dy } })) }
        : {}),
      ...(item.decorations !== undefined
        ? { decorations: item.decorations.map((d) => ({ ...d, x: d.x - dx, y: d.y - dy })) }
        : {}),
      ...(item.borderEdges !== undefined
        ? { borderEdges: item.borderEdges.map((e) => ({ ...e, x: e.x - dx, y: e.y - dy })) }
        : {}),
      ...(item.diagonals !== undefined
        ? { diagonals: item.diagonals.map((d) => ({ ...d, x1: d.x1 - dx, y1: d.y1 - dy, x2: d.x2 - dx, y2: d.y2 - dy })) }
        : {}),
    };
    if (stripRotation) delete next.rotation;
    return next;
  });

/**
 * 걸침 스팬의 서브-PDF 스니펫을 만든다 (§9.3 — 프레임 전체를 1회 그린다).
 *
 * @param span - 스팬 인쇄 데이터
 * @param fonts - 스니펫 문서에 임베드할 폰트
 * @param realImages - 이미지 경로 맵
 * @returns 스니펫 PDF 바이트 (Uint8Array)
 * @throws 이미지/폰트 합성 실패 시 전파
 *
 * @example
 * ```ts
 * const bytes = await buildSpanSnippet(span, fonts, realImages);
 * ```
 */
const buildSpanSnippet = async (
  span: CrossPageSpanPostData,
  fonts: FontEntry[],
  realImages: Map<string, RealImageInfo>,
): Promise<Uint8Array> => {
  const snippetDoc = await PDFDocument.create();
  snippetDoc.registerFontkit(fontkit);
  const snippetFontCache = await embedFonts(snippetDoc, fonts);
  const snippetPage = snippetDoc.addPage([span.widthMm * MM_TO_PT, span.heightMm * MM_TO_PT]);
  // 회전 스팬은 스니펫을 **회전 전 로컬**로 그린다 — postData 원점(변환된 로컬
  // 원점)만큼 이동하고 rotation 필드를 제거한 뒤, 배치 시 전체를 회전한다.
  const rotated = span.rotationDeg !== undefined;
  const origin = rotated ? span.postData[0]?.rect : undefined;
  const dx = rotated ? (origin?.x ?? 0) : span.xMm;
  const dy = rotated ? (origin?.y ?? 0) : span.yMm;
  await drawPageContent({
    pdfDoc: snippetDoc,
    page: snippetPage,
    postData: translatePostData(span.postData, dx, dy, rotated),
    fontCache: snippetFontCache,
    realImages,
  });
  return snippetDoc.save({ useObjectStreams: false });
};

type DrawPageContentOptions = {
  pdfDoc: PDFDocument;
  page: ReturnType<PDFDocument['addPage']>;
  postData: PrintPostData[];
  fontCache: FontCache;
  realImages: Map<string, RealImageInfo>;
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
const drawPageContent = async (options: DrawPageContentOptions): Promise<void> => {
  const { pdfDoc, page, postData, fontCache, realImages } = options;

  // 배경(td, frame)은 테두리/내용 아래에 깔려야 하므로 먼저 그린다.
  // postData는 table → TR → TD → frame → textFrame/image 순서로 push되므로,
  // 단일 루프로 처리하면 table border 위에 td 배경이 덮이는 문제가 발생한다.
  for (const postItem of postData) {
    const type = postItem.data.type;

    if (type === 'td') {
      const { backgroundColor, backgroundOpacity, rect, rotation } = postItem as PrintPostData<TableCellData>;
      if (backgroundColor !== undefined) {
        drawBackground(page, {
          color: backgroundColor,
          rect,
          ...(backgroundOpacity !== undefined && { opacity: backgroundOpacity }),
          ...(rotation !== undefined && { rotation }),
        });
      }
    } else if (type === 'frame') {
      const { rect, backgroundColor, backgroundOpacity, rotation } = postItem as PrintPostData<FrameData>;
      if (backgroundColor !== undefined) {
        drawBackground(page, {
          color: backgroundColor,
          rect,
          ...(backgroundOpacity !== undefined && { opacity: backgroundOpacity }),
          ...(rotation !== undefined && { rotation }),
        });
      }
    }
  }

  // 이미지 오버레이를 먼저 그린다 — 브라우저는 프레임 테두리 오버레이(z-index 99999)가
  // 이미지 위에 렌더링되므로, PDF(후행 우선)에서도 테두리 그리기보다 이미지를 먼저 얹는다.
  for (const postItem of postData) {
    if (postItem.data.type !== 'image') continue;
    const { data, rect, rotation } = postItem as PrintPostData<ImageData>;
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
      targetPage: page,
      imagePath: absolutePath,
      rect,
      image: {
        x: data.x ?? 0,
        y: data.y ?? 0,
        width: data.width ?? 0,
        height: data.height ?? 0,
      },
      ...(rotation !== undefined && { rotation }),
      skipPathExtraction: realInfo.skipPathExtraction,
    });
  }

  // 테두리(table border edges, frame border) + 대각선(td) + 내용(textFrame)을 그린다.
  for (const postItem of postData) {
    const type = postItem.data.type;

    if (type === 'table') {
      const tablePost = postItem as PrintPostData<TableData>;
      const { borderEdges, tableRowCount, tableColCount, rotation } = tablePost;
      if (borderEdges !== undefined && borderEdges.length > 0) {
        // 회전 테이블이면 엣지 원점도 T·로컬 — 보더를 회전 프레임에서 그린다 (§3.1).
        drawTableBorderEdges(page, {
          edges: borderEdges,
          rowCount: tableRowCount ?? 0,
          colCount: tableColCount ?? 0,
          ...(rotation !== undefined && { rotation }),
        });
      }
    } else if (type === 'td') {
      const { diagonals } = postItem as PrintPostData<TableCellData>;
      if (diagonals !== undefined && diagonals.length > 0) {
        drawDiagonals(page, { diagonals });
      }
    } else if (type === 'text-frame') {
      const { chars, decorations, rotation } = postItem as PrintPostData<TextFrameData>;
      if (chars !== undefined && chars.length > 0) {
        drawTextFrameChars(page, fontCache, chars, rotation);
      }
      // decorations 좌표도 회전 문단이면 T·로컬 원점 — 글자와 같은 프레임에서 그린다.
      drawTextDecorations(page, { decorations: decorations ?? [], ...(rotation !== undefined && { rotation }) });
    } else if (type === 'frame') {
      const { data, rect, color, rotation } = postItem as PrintPostData<FrameData>;

      // 테두리 — borderColor(color)가 있고 두께가 0보다 큰 선분만 그린다.
      const hasBorder = color !== undefined
        && (data.borderTopWidth || data.borderBottomWidth || data.borderLeftWidth || data.borderRightWidth);
      if (hasBorder) {
        drawBorder(page, {
          color,
          rect,
          ...(rotation !== undefined && { rotation }),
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
export const renderPdf = async (options: RenderPdfOptions): Promise<RenderPdfResult> => {
  const { pages, fonts, realImages, outputDir } = options;
  const spans = options.spans ?? [];
  const pageNumbers = options.pageNumbers;
  const snippetBytes = new Map<string, Uint8Array>();
  let embeddedSnippets = new Map<string, PDFEmbeddedPage>();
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
      embeddedSnippets = new Map();
      chunkPageIndex = 0;
    }
    const page = pdfDoc.addPage([pageData.widthMm * MM_TO_PT, pageData.heightMm * MM_TO_PT]);
    const pageNumber = pageNumbers?.[totalPageIndex] ?? totalPageIndex + 1;
    const pageSpans = spans
      .filter((span) => span.pageNumbers.includes(pageNumber))
      .sort((a, b) => a.zIndex - b.zIndex);

    /**
     * 스팬 스니펫을 이 면의 물리 경계로 클립해 그린다 (§9.3-3).
     *
     * @param span - 이 면에 걸치는 스팬
     * @returns 없음
     * @throws 스니펫 합성/임베드 실패 시 전파
     */
    const drawSpan = async (span: CrossPageSpanPostData): Promise<void> => {
      let bytes = snippetBytes.get(span.frameId);
      if (bytes === undefined) {
        bytes = await buildSpanSnippet(span, fonts, realImages);
        snippetBytes.set(span.frameId, bytes);
      }
      let embeddedPage = embeddedSnippets.get(span.frameId);
      if (embeddedPage === undefined) {
        const embeddedPages = await pdfDoc.embedPdf(bytes);
        embeddedPage = embeddedPages[0];
        if (embeddedPage !== undefined) embeddedSnippets.set(span.frameId, embeddedPage);
      }
      if (embeddedPage === undefined) return;

      const { width: pageWidthPt, height: pageHeightPt } = page.getSize();
      const index = span.pageNumbers.indexOf(pageNumber);
      const offset = index >= 0 ? (span.offsets[index] ?? 0) : 0;

      let xPt: number;
      let yPt: number;
      let rotateDeg: number | undefined;
      if (span.rotationDeg !== undefined) {
        // 중심 회전 등가: 스니펫의 회전 후 좌하단(로컬 (0,H))을 앵커로 -θ 회전한다.
        const w = span.widthMm;
        const h = span.heightMm;
        const rad = (span.rotationDeg * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const centerX = span.xMm + w / 2;
        const centerY = span.yMm + h / 2;
        const cornerX = centerX + (-w / 2) * cos - (h / 2) * sin;
        const cornerY = centerY + (-w / 2) * sin + (h / 2) * cos;
        xPt = (cornerX - offset) * MM_TO_PT;
        yPt = pageHeightPt - cornerY * MM_TO_PT;
        rotateDeg = -span.rotationDeg;
      } else {
        xPt = (span.xMm - offset) * MM_TO_PT;
        yPt = pageHeightPt - (span.yMm + span.heightMm) * MM_TO_PT;
      }

      page.pushOperators(pushGraphicsState());
      page.pushOperators(
        moveTo(0, 0),
        lineTo(pageWidthPt, 0),
        lineTo(pageWidthPt, pageHeightPt),
        lineTo(0, pageHeightPt),
        closePath(),
        clip(),
        endPath(),
      );
      page.drawPage(embeddedPage, {
        x: xPt,
        y: yPt,
        width: span.widthMm * MM_TO_PT,
        height: span.heightMm * MM_TO_PT,
        ...(rotateDeg !== undefined ? { rotate: degrees(rotateDeg) } : {}),
      });
      page.pushOperators(popGraphicsState());
    };

    if (pageSpans.length === 0) {
      await drawPageContent({
        pdfDoc,
        page,
        postData: pageData.postData,
        fontCache,
        realImages,
      });
    } else {
      // z 병합 (§9.3-4) — 로컬 항목을 스팬 z 기준 버킷으로 나눠 그린다.
      // 같은 z는 로컬이 나중에 그려져 위에 온다 (D-12 동일 z 타이 계약).
      const zOf = (item: PrintPostData): number => (item.data as { zIndex?: number }).zIndex ?? 0;
      const drawn = new Set<PrintPostData>();
      for (const span of pageSpans) {
        const bucket = pageData.postData.filter((item) => !drawn.has(item) && zOf(item) < span.zIndex);
        if (bucket.length > 0) {
          await drawPageContent({ pdfDoc, page, postData: bucket, fontCache, realImages });
          for (const item of bucket) drawn.add(item);
        }
        await drawSpan(span);
      }
      const rest = pageData.postData.filter((item) => !drawn.has(item));
      if (rest.length > 0) {
        await drawPageContent({ pdfDoc, page, postData: rest, fontCache, realImages });
      }
    }
    chunkPageIndex++;
    totalPageIndex++;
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
  }

  logger.log('pdf-lib PDF saved', { path: outputPath, pages: totalPageIndex, chunks: chunkPaths.length });

  return { finalPdfPath: outputPath };
};