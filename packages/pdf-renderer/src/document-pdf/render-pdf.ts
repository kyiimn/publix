import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { createLogger } from '@publix/core';
import type { InkManagerConfig, PrintColorSpec } from '@publix/core';
import {
  drawBorder,
  drawBackground,
  drawLine,
  drawTableBorderEdges,
  drawDiagonals,
  drawTextDecorations,
  drawColumnRules,
  buildOpacityGraphicsStateOperator,
  buildOverprintGraphicsStateOperator,
  createPdfColorSpaceFactory,
  createPdfColorSpaceRegistry,
  emitFillColorOps,
  emitStrokeColorOps,
  getIccProfileId,
  toPdfTargetColor,
  type PdfColorSpaceRegistry,
  type PdfColorTargetSpace,
  type ResolvedPdfColor,
} from '@publix/imaging';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFFont,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFPage,
  PDFRawStream,
  PDFRef,
  PDFStream,
  decodePDFRawStream,
  setFillingColor,
  setStrokingColor,
  type Color,
  pushGraphicsState,
  popGraphicsState,
  translate,
  rotateDegrees,
  scale,
  skewDegrees,
  setLineWidth,
  setTextRenderingMode,
  TextRenderingMode,
  moveTo,
  lineTo,
  closePath,
  clip,
  endPath,
  beginText,
  endText,
  setFontAndSize,
  setTextMatrix,
  showText,
} from 'pdf-lib';
import { pdfLibFontkit } from './fontkit-adapter.js';
import type { PrintPostData, PrintPostDataChar, FrameData, ImageData, TextFrameData, TableCellData, TableData, FrameBorderStyle } from 'layout-element/engine';
import { resolveEffectiveCornerRadii, hasNonZeroCornerRadius, resolveLineStyle } from 'layout-element/engine';
import { overlayImageOnPdf } from './overlay-image.js';
import { readContentOperations } from './pdf-content-reader.js';
import type { FontEntry, RealImageInfo } from './types.js';
import type { PageCrossPageSnippet, PagePostData, ExtractedSpreadRecord } from './extract-post-data.js';
import { mergePdfs } from './merge-pdfs.js';
import { normalizeEmbeddedCidType0Fonts } from './normalize-cid-type0-fonts.js';
import {
  MM_TO_PT,
  PRINT_MARK_MARGIN_MM,
  PRINT_MARK_MARGIN_PT,
  drawPrintMarks,
  type PrintMarksOptions,
} from './print-marks.js';
import { buildPdfx4XmpMetadata, createPdfx4DocumentId } from './pdfx4/xmp-metadata.js';
import { stampPdfx4, assertValidPdfx4OutputIntent } from './pdfx4/stamp-pdfx4.js';
import { deduplicateIccStreams } from './pdfx4/deduplicate-icc-streams.js';
import { validatePdfx4, formatPdfx4Violations } from './pdfx4/validate-pdfx4.js';
import { outputIntentColorSpaceFromIcc } from './pdfx4/types.js';
import type { ExternalOutputProfileRef, JpxPolicy, MissingFontPolicy, MissingGlyphPolicy, OutputIntentColorSpace, Pdfx4ConformanceMode, Pdfx4Options, SpotColorPolicy } from './pdfx4/types.js';
import {
  MAX_FLATTEN_CLIP_BLEED_PT,
  MIN_FLATTEN_CLIP_BLEED_PT,
  flattenPdf,
} from './flatten-pdf.js';
import { assertValidPdfx1aOutputIntent, stampPdfx1a } from './pdfx1a/stamp-pdfx1a.js';
import { validatePdfx1a, formatPdfx1aViolations } from './pdfx1a/validate-pdfx1a.js';
import { collectPlacedArtworks, resolveInkPlan, runWithIccProfilePath, type ResolvedInkPlan } from './ink-plan/index.js';
import {
  DEFAULT_PDFX1A_VERSION,
  PDFX1A_FLATTEN_TIMEOUT_MS,
  resolvePdfx1aVersionSpec,
  type Pdfx1aOptions,
  type Pdfx1aVersion,
} from './pdfx1a/types.js';
import type { PdfxProfile } from './pdfx/types.js';
import {
  PDFX1A_MAX_FLATTEN_DPI,
  PDFX1A_MAX_FLATTEN_QUALITY,
  PDFX1A_MIN_FLATTEN_DPI,
  PDFX1A_MIN_FLATTEN_QUALITY,
} from '@publix/dto';
import { ROTATION_EPSILON_DEG, quietUnlinkAsync } from './utils.js';

const logger = createLogger('RenderPdf');

const DEFAULT_BORDER_STYLE: FrameBorderStyle = 'solid';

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
  /** PDF/X-4 output options (omitted = existing CMYK press PDF behaviour). */
  pdfx?: Pdfx4Options;
  /** PDF/X-1a:2001 output options (mutually exclusive with `pdfx`). */
  pdfx1a?: Pdfx1aOptions;
  /**
   * Pre-resolved document-wide ink plan. When provided, `pages` is consumed
   * streaming as before. When omitted, `pages` is materialized once and a plan
   * is resolved via {@link resolveInkPlan} (using `inkManager`, `pdfx`/`pdfx1a`
   * spot policy, and the OutputIntent ICC when present).
   */
  inkPlan?: ResolvedInkPlan;
  /**
   * Document-level Ink Manager configuration used when resolving an ink plan
   * (ignored when `inkPlan` is supplied directly).
   */
  inkManager?: InkManagerConfig;
  /**
   * Enables spot-colour preservation for placed external artwork (DTP only).
   * The actual artwork wiring (PSD/TIFF/PDF/EPS spot channel extraction and
   * re-writing) is applied by downstream units; this flag is forwarded for that
   * contract and has no effect on the native object path.
   */
  enableExternalArtworkSpots?: boolean;
};

export type PdfOutlineNodeSpec = {
  title: string;
  pageIndex: number;
  children?: PdfOutlineNodeSpec[];
  /** 북 통합 PDF에서 소속 문서 ID. omit-when-undefined. */
  documentId?: string;
};

export type PdfLinkAnnotationSpec = {
  sourcePageIndex: number;
  rectMm: { x: number; y: number; width: number; height: number };
  targetPageIndex: number;
  /** 북 통합 PDF에서 대상 문서 ID. omit-when-undefined. */
  targetDocumentId?: string;
};

export type RenderPdfResult = {
  finalPdfPath: string;
  /**
   * Number of pages yielded by `options.pages`.
   *
   * Note: in non-PDF/X-4 mode, if `options.pages` yields 0 pages, `pdf-lib`
   * silently emits 1 blank page on save while `pageCount` stays `0`.
   * In PDF/X-4 mode, 0-page input throws explicitly.
   */
  pageCount: number;
};

type FontKey = string;
type FontCache = Map<FontKey, PDFFont>;

const PDFX4_PRODUCER = 'publix';
const PDFX4_CREATOR_TOOL = 'publix-pdf-renderer';

type Pdfx4RenderContext = {
  options: Pdfx4Options | Pdfx1aOptions;
  profile: PdfxProfile;
  outputIntentProfileId: string;
  outputIntentIccProfile: Uint8Array;
  outputIntentColorSpace: OutputIntentColorSpace;
  conformance: Pdfx4ConformanceMode;
  externalProfileRef?: ExternalOutputProfileRef;
  spotColorPolicy: SpotColorPolicy;
  missingGlyphPolicy: MissingGlyphPolicy;
  missingFontPolicy: MissingFontPolicy;
  assumeSrgbForUntaggedRgb: boolean;
  rejectLegacyAi: boolean;
  jpxPolicy: JpxPolicy;
  allowJpxDecode: boolean;
  nextFontTag: number;
  warnedMissingFonts: Set<string>;
};

type Pdfx4TextContext = {
  context: Pdfx4RenderContext;
  charSets: Map<PDFFont, ReadonlySet<number>>;
};

/**
 * Per-page ink rendering context threaded into the draw pipeline.
 *
 * `inkPlan` is the resolved document-wide ink plan, `colorRegistry` is the
 * page-local colour-space registry (shared across all items on the page), and
 * `targetColorSpace` is the OutputIntent colour space used for process colours.
 */
type PageInkContext = {
  inkPlan: ResolvedInkPlan;
  colorRegistry: PdfColorSpaceRegistry;
  targetColorSpace: OutputIntentColorSpace;
  /** Target PDF spot-colour profile for image snippet/colorize paths. */
  spotProfile: 'pdfx4' | 'pdfx1a';
  /** True when `options.enableExternalArtworkSpots` was set (DTP external-artwork spot wiring). */
  enableExternalArtworkSpots: boolean;
};

const buildFontKey = (family: string): FontKey => family;

const FONT_TAG_LENGTH = 6;
const ASCII_UPPER_A = 65;
const ALPHABET_SIZE = 26;
const MAX_POSTSCRIPT_NAME_LENGTH = 60;
const NORMAL_FONT_WEIGHT = 400;
const CMYK_CHANNEL_MAX = 255;
const WIDTH_RATIO_COMPENSATION = 0.95;
const CLIP_ROTATION_EPSILON_DEG = 1e-6; // Looser than ROTATION_EPSILON_DEG: frame - image rotation subtraction accumulates fp noise.
const DEG_TO_RAD = Math.PI / 180;
const MAX_FONT_TAG_INDEX = ALPHABET_SIZE ** FONT_TAG_LENGTH;
const VARIATION_SELECTOR_START = 0xfe00;
const VARIATION_SELECTOR_END = 0xfe0f;
const VARIATION_SELECTOR_SUPP_START = 0xe0100;
const VARIATION_SELECTOR_SUPP_END = 0xe01ef;

/**
 * 인코딩한 서브셋 태그 인덱스를 PDF Reference 1.6 요구 형식(대문자 6자)으로 바꾼다.
 *
 * PDF/X-4의 BaseFont 서브셋 접두사는 대문자 6자여야 한다(A9). 인덱스 0 → `AAAAAA`.
 * `deriveFontTagOffset`이 `[0, MAX_FONT_TAG_INDEX)` 범위에서 시작 오프셋을 고르므로
 * `index % MAX_FONT_TAG_INDEX`로 순환한다.
 *
 * @param index - 렌더 전체에서 증가하는 폰트 순번 (0 이상의 정수).
 * @returns 대문자 6자 서브셋 태그.
 * @throws {Error} 인덱스가 0 이상의 정수가 아니면 발생한다.
 */
const encodeFontTag = (index: number): string => {
  if (!Number.isInteger(index) || index < 0) {
    throw new Error(`Pdfx4: font subset tag index must be a non-negative integer: ${index}`);
  }
  let value = index % MAX_FONT_TAG_INDEX;
  let tag = '';
  for (let i = 0; i < FONT_TAG_LENGTH; i++) {
    tag = String.fromCharCode(ASCII_UPPER_A + (value % ALPHABET_SIZE)) + tag;
    value = Math.floor(value / ALPHABET_SIZE);
  }
  return tag;
};

/**
 * Derives a deterministic starting subset-tag index from the document key (or
 * title) so generated font prefixes avoid colliding with embedded artwork tags
 * such as `ABCDEF+...`.
 *
 * @param seed - Stable document identifier (`documentKey ?? documentTitle`).
 * @returns Starting tag offset in `0..MAX_FONT_TAG_INDEX - 1`.
 * @throws This function does not throw.
 */
const deriveFontTagOffset = (seed: string): number => {
  const digest = createHash('sha256').update(seed).digest();
  const value = digest.readUInt32BE(0);
  return value % MAX_FONT_TAG_INDEX;
};

/**
 * 폰트 family를 PostScript 이름 규칙에 맞게 정제한다.
 *
 * pdf-lib `customName`에 쓰는 이름이므로 `[A-Za-z0-9_.-]` 외 문자를 `_`로 바꾸고
 * 숫자/기호로 시작하면 `F`를 앞에 붙인다.
 *
 * @param family - 폰트 family 문자열 (한글 포함 가능).
 * @returns 60자 이하의 PostScript 이름.
 * @throws This function does not throw.
 */
const sanitizePostScriptName = (family: string): string => {
  const cleaned = family.replace(/[^A-Za-z0-9_.-]/g, '_').replace(/^[^A-Za-z]/, (c) => `F${c}`);
  return cleaned.length > 0 ? cleaned.slice(0, MAX_POSTSCRIPT_NAME_LENGTH) : 'Font';
};

/**
 * 글리프가 없어도 그리지 않고 건너뛰어도 되는 보이지 않는 문자인지 판정한다 (AD-6).
 *
 * 공백·제어·서식 문자, 폭 없는 공백 계열(U+200B–U+200F), 방향성 문자(U+202A–U+202E),
 * 워드 조이너(U+2060–U+206F), 이형 선택자(U+FE00–U+FE0F), 보충 이형 선택자(U+E0100–U+E01EF),
 * BOM을 보이지 않는 문자로 본다.
 *
 * @param codePoint - 검사할 유니코드 코드 포인트.
 * @returns 보이지 않는 문자면 true.
 * @throws This function does not throw.
 */
const isInvisibleGlyph = (codePoint: number): boolean => {
  if (codePoint >= VARIATION_SELECTOR_START && codePoint <= VARIATION_SELECTOR_END) return true;
  if (codePoint >= VARIATION_SELECTOR_SUPP_START && codePoint <= VARIATION_SELECTOR_SUPP_END) return true;
  const ch = String.fromCodePoint(codePoint);
  return /[\p{Cc}\p{Cf}\s]/u.test(ch);
};

const pageFontKeys = new WeakMap<PDFPage, Map<PDFFont, PDFName>>();

/**
 * 면·폰트 쌍마다 한 번만 등록한 Font 리소스 키를 돌려준다 (A9, R7).
 *
 * pdf-lib `drawText`는 호출마다 새 Font 리소스 키를 추가하므로, X-4 모드에서는
 * 저수준 `Tf` 연산자 경로가 이 캐시 키를 재사용해 리소스 폭증을 막는다.
 *
 * @param page - 대상 PDF 면.
 * @param font - 임베드된 pdf-lib 폰트.
 * @returns 해당 면의 폰트 리소스 이름.
 * @throws pdf-lib 사전 등록 실패 시 그대로 전파된다.
 */
const getPageFontKey = (page: PDFPage, font: PDFFont): PDFName => {
  let map = pageFontKeys.get(page);
  if (map === undefined) {
    map = new Map();
    pageFontKeys.set(page, map);
  }
  const existing = map.get(font);
  if (existing !== undefined) return existing;
  const key = page.node.newFontDictionary(font.name, font.ref);
  map.set(font, key);
  return key;
};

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

/**
 * Detects whether a TrueType/OpenType font binary contains a given SFNT table
 * (e.g. `fvar` for variable fonts).
 *
 * Variable fonts are embedded in full (`subset: false`) as a safety net against
 * `glyf` table corruption (odd-length byte misalignment, missing/garbled glyphs
 * in Ghostscript and RIPs) when subsetting variable TrueType/OpenType fonts
 * such as `PretendardVariable.ttf`.
 *
 * @param bytes - Raw font file bytes.
 * @param tableTag - Four-character ASCII SFNT table tag.
 * @returns True when the font has a valid SFNT header containing `tableTag`.
 * @throws This function does not throw.
 */
const hasSfntTable = (bytes: Uint8Array, tableTag: string): boolean => {
  if (bytes.byteLength < 12 || tableTag.length !== 4) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sfntVersion = view.getUint32(0, false);
  const isKnownSfnt =
    sfntVersion === 0x00010000 // TrueType
    || sfntVersion === 0x4f54544f // 'OTTO' (CFF/OpenType)
    || sfntVersion === 0x74727565; // 'true' (Apple TrueType)
  if (!isKnownSfnt) return false;
  const numTables = view.getUint16(4, false);
  const tableDirEnd = 12 + numTables * 16;
  if (tableDirEnd > bytes.byteLength) return false;
  for (let i = 0; i < numTables; i++) {
    const recordOffset = 12 + i * 16;
    const tag = String.fromCharCode(
      bytes[recordOffset] ?? 0,
      bytes[recordOffset + 1] ?? 0,
      bytes[recordOffset + 2] ?? 0,
      bytes[recordOffset + 3] ?? 0,
    );
    if (tag === tableTag) return true;
  }
  return false;
};

const SFNT_TAG_TTCF = 0x74746366; // 'ttcf' (TrueType/OpenType Font Collection)

/**
 * Detects TrueType/OpenType Font Collection headers (`ttcf`, `.ttc`/`.otc`).
 *
 * `pdf-lib@1.17.1` requires a single font binary and cannot directly embed
 * a `FontCollection` returned by `fontkit.create()`.
 *
 * @param bytes - Raw font file bytes.
 * @returns True when `bytes` begins with the `ttcf` collection magic tag.
 * @throws This function does not throw.
 */
const isFontCollectionHeader = (bytes: Uint8Array): boolean => {
  if (bytes.byteLength < 4) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(0, false) === SFNT_TAG_TTCF;
};

/**
 * Embeds all unique font entries into a chunk `PDFDocument`, assigning unique
 * uppercase subset prefixes in PDF/X-4 mode.
 *
 * @param pdfDoc - Target chunk `PDFDocument`.
 * @param fonts - Font entries to embed (deduplicated by `family`).
 * @param x4ctx - Optional PDF/X-4 rendering context for subset tags and glyph sets.
 * @returns Font cache keyed by family and per-font supported code-point sets.
 * @throws {Error} When `pdfDoc.embedFont` fails (subset tag indices wrap modulo `MAX_FONT_TAG_INDEX` via `encodeFontTag`).
 */
const embedFonts = async (
  pdfDoc: PDFDocument,
  fonts: FontEntry[],
  x4ctx?: Pdfx4RenderContext,
): Promise<{ cache: FontCache; charSets: Map<PDFFont, ReadonlySet<number>> }> => {
  const cache: FontCache = new Map();
  const charSets = new Map<PDFFont, ReadonlySet<number>>();
  for (const entry of fonts) {
    const key = buildFontKey(entry.family);
    if (cache.has(key)) continue;
    const buffer = Buffer.from(entry.base64Data, 'base64');
    if (isFontCollectionHeader(buffer)) {
      throw new Error(
        `Unsupported font collection (.ttc/.otc) for family "${entry.family}"; extract a single .ttf or .otf font file instead`,
      );
    }
    // Variable font subsetting can corrupt the `glyf` table (odd length, 1-byte
    // misalignment, missing glyphs in RIPs). Keep variable fonts in full
    // (`subset: false`) as a safety net.
    const isVariableFont = hasSfntTable(buffer, 'fvar');
    const shouldSubset = !isVariableFont;
    if (isVariableFont) {
      logger.warn('Variable font detected; disabling font subsetting to prevent glyf corruption', {
        family: entry.family,
      });
    }
    let font: PDFFont;
    if (x4ctx !== undefined) {
      const baseName = sanitizePostScriptName(entry.family);
      const customName = shouldSubset
        ? `${encodeFontTag(x4ctx.nextFontTag++)}+${baseName}`
        : baseName;
      font = await pdfDoc.embedFont(buffer, { subset: shouldSubset, customName });
      charSets.set(font, new Set(font.getCharacterSet()));
    } else {
      font = await pdfDoc.embedFont(buffer, { subset: shouldSubset });
    }
    cache.set(key, font);
  }
  return { cache, charSets };
};

/**
 * Resolves an embedded font by family.
 *
 * Plan A9 contract (default `missingFontPolicy: 'fallback'`): missing requested
 * families fall back to the first embedded font, log a one-time warning in
 * PDF/X-4 mode, and check glyph coverage against the actually selected
 * `PDFFont`. When `missingFontPolicy` is `'error'`, throws immediately instead
 * of falling back.
 *
 * @param cache - Embedded font cache.
 * @param fontFamily - Requested font family name.
 * @param x4 - Optional PDF/X-4 text context for warnings and strict font policy.
 * @returns Matching `PDFFont`, or the first embedded font when fallback is allowed.
 * @throws {Error} When no fonts are embedded, or when `missingFontPolicy` is `'error'`
 *   and `fontFamily` is absent from `cache`.
 */
const resolveFont = (cache: FontCache, fontFamily: string, x4?: Pdfx4TextContext): PDFFont => {
  const key = buildFontKey(fontFamily);
  const exact = cache.get(key);
  if (exact !== undefined) return exact;
  if (x4?.context.missingFontPolicy === 'error') {
    throw new Error(`Pdfx4: font family "${fontFamily}" is not embedded`);
  }
  const fallback = cache.values().next();
  if (fallback.done === false) {
    if (x4 !== undefined && !x4.context.warnedMissingFonts.has(key)) {
      x4.context.warnedMissingFonts.add(key);
      logger.warn('PDF/X-4 font family not embedded; falling back to first embedded font', {
        requestedFamily: fontFamily,
        fallbackFont: fallback.value.name,
      });
    }
    return fallback.value;
  }
  throw new Error('No fonts embedded in PDF document');
};

/**
 * 글자 하나를 그린다 — X-4 모드에서는 면·폰트별 Font 리소스 키를 재사용하는
 * 저수준 텍스트 연산자 경로(`BT`/`Tf`/`Tm`/`Tj`/`ET`)를 쓰고, 그 외에는
 * `page.drawText`와 동일한 기하를 그대로 유지한다.
 *
 * @param page - 대상 PDF 면.
 * @param font - 선택된 pdf-lib 폰트.
 * @param text - 그릴 문자열 (글리프 검사로 걸러진 실제 출력 글자).
 * @param x - PDF 좌표계 x (pt).
 * @param y - PDF 좌표계 y (pt, 베이스라인).
 * @param size - 글자 크기 (pt).
 * @param color - Target-space fill colour.
 * @param x4 - PDF/X-4 텍스트 컨텍스트 (없으면 기존 drawText 경로).
 * @returns 없음.
 * @throws pdf-lib 저수준 연산자 작성 실패 시 그대로 전파된다.
 */
const drawSingleGlyph = (
  page: PDFPage,
  font: PDFFont,
  text: string,
  x: number,
  y: number,
  size: number,
  color: Color,
  x4?: Pdfx4TextContext,
): void => {
  if (x4 !== undefined) {
    const fontKey = getPageFontKey(page, font);
    const encoded = font.encodeText(text);
    page.pushOperators(
      pushGraphicsState(),
      beginText(),
      setFillingColor(color),
      setFontAndSize(fontKey, size),
      setTextMatrix(1, 0, 0, 1, x, y),
      showText(encoded),
      endText(),
      popGraphicsState(),
    );
    return;
  }
  page.drawText(text, { x, y, size, font, color });
};

type SourceColor = { c: number; m: number; y: number; k: number };

/**
 * Returns `true` when a resolved colour explicitly requests overprint.
 *
 * @param color - Fully-resolved PDF colour.
 * @returns `true` when `overprint === true` on an overprint-capable kind.
 * @throws This function does not throw.
 */
const resolvedOverprint = (color: ResolvedPdfColor | undefined): boolean =>
  color !== undefined
  && (color.kind === 'cmyk' || color.kind === 'registration' || color.kind === 'separation' || color.kind === 'devicen')
  && color.overprint === true;

/** True when a resolved colour explicitly requests knockout (`overprint: false`). */
const resolvedExplicitKnockout = (color: ResolvedPdfColor | undefined): boolean =>
  color !== undefined
  && (color.kind === 'cmyk' || color.kind === 'registration' || color.kind === 'separation' || color.kind === 'devicen')
  && color.overprint === false;

/**
 * Extracts the overprint mode (`0 | 1`) carried by a resolved colour.
 *
 * @param color - Fully-resolved PDF colour.
 * @returns Overprint mode, or `undefined` for non-overprint-capable kinds.
 * @throws This function does not throw.
 */
const resolvedOverprintMode = (color: ResolvedPdfColor | undefined): 0 | 1 | undefined => {
  if (color === undefined) return undefined;
  return color.kind === 'cmyk' || color.kind === 'registration' || color.kind === 'separation' || color.kind === 'devicen'
    ? color.overprintMode
    : undefined;
};

/** 레거시 CMYK color가 생략된 별색 전용 선/테두리 그리기용 폴백 (resolvedColor가 우선한다). */
const FALLBACK_BLACK_CMYK: { c: number; m: number; y: number; k: number } = { c: 0, m: 0, y: 0, k: 255 };

/**
 * Returns `true` when a resolved colour is a plain process CMYK with no
 * overprint, so it can reuse the legacy CMYK drawing path byte-identically.
 *
 * @param color - Fully-resolved PDF colour.
 * @returns `true` for `{ kind: 'cmyk', overprint !== true, overprintMode === undefined }`.
 * @throws This function does not throw.
 */
const isLegacyProcessColor = (color: ResolvedPdfColor): boolean =>
  color.kind === 'cmyk' && color.overprint === undefined && color.overprintMode === undefined;

/**
 * Creates colour-operator emitters bound to an OutputIntent colour space so
 * rendered CMYK `ColorSet` values are emitted in CMYK, Gray, or RGB without
 * introducing prohibited device colour operators.
 *
 * The optional ink context supplies the per-page target colour space (its
 * `targetColorSpace` wins over `colorSpace`); the raw text-drawing path resolves
 * spot colours via `emitFillColorOps`/`emitStrokeColorOps`. Omitting `ink`
 * preserves the legacy CMYK-only behaviour.
 *
 * @param colorSpace - OutputIntent colour space family.
 * @param ink - Optional per-page ink context (ink plan + colour-space registry + target space).
 * @returns Fill/stroke operator factory plus pdf-lib colour converter.
 * @throws This function does not throw.
 */
export const createColorEmitter = (
  colorSpace: OutputIntentColorSpace,
  ink?: PageInkContext,
  isPdfxMode = false,
) => {
  const targetColorSpace: PdfColorTargetSpace = ink?.targetColorSpace ?? colorSpace;
  const allowUnprofiledFallback = !isPdfxMode;
  return {
    targetColorSpace,
    color: (color: SourceColor): Color => toPdfTargetColor(color, targetColorSpace, { allowUnprofiledFallback }),
    fill: (color: SourceColor) => setFillingColor(toPdfTargetColor(color, targetColorSpace, { allowUnprofiledFallback })),
    stroke: (color: SourceColor) => setStrokingColor(toPdfTargetColor(color, targetColorSpace, { allowUnprofiledFallback })),
  };
};

/**
 * Draws all positioned glyphs for a text frame, handling rotation, opacity,
 * synthetic bold/italic, width ratio, outline 2-pass rendering, and PDF/X-4
 * missing-glyph policy enforcement.
 *
 * When `ink` is supplied, characters carrying a `colorSpec`/`outlineColorSpec`
 * are resolved through the ink plan and drawn with raw colour operators
 * (`cs`/`scn`/`CS`/`SCN`) plus optional per-glyph overprint `gs`. Characters
 * without a spec, and plain process CMYK specs, keep the legacy byte-identical
 * path.
 *
 * @param page - Target PDF page.
 * @param cache - Embedded font cache.
 * @param chars - Positioned glyph entries emitted by `extractPostData`.
 * @param rotationDeg - Optional frame rotation angle in degrees.
 * @param opacity - Optional frame opacity (`0..1`).
 * @param x4 - Optional PDF/X-4 text context.
 * @param ink - Optional resolved ink plan + page colour-space registry.
 * @returns Nothing.
 * @throws {Error} When a visible glyph is missing in PDF/X-4 `error` policy or
 *   when no fonts are embedded.
 */
const drawTextFrameChars = (
  page: PDFPage,
  cache: FontCache,
  chars: PrintPostDataChar[],
  rotationDeg?: number,
  opacity?: number,
  x4?: Pdfx4TextContext,
  ink?: PageInkContext,
): void => {
  const gsOp = buildOpacityGraphicsStateOperator(page, opacity);
  if (gsOp) page.pushOperators(pushGraphicsState(), gsOp);
  try {
    const targetColorSpace = ink?.targetColorSpace ?? x4?.context.outputIntentColorSpace ?? 'CMYK';
    const colorRegistry = ink?.colorRegistry;
    const allowUnprofiledFallback = x4 === undefined;
    const emitter = createColorEmitter(targetColorSpace, ink, x4 !== undefined);
    const { height: pdfHeightPt } = page.getSize();
    // 계약 (docs/ENGINE.md § 13.3): 회전 존재 시 char rect 원점도 T·로컬이고
    // 글자 각도는 엔트리 rotation 상속 — θ는 화면(y-down) 반시계 + 이므로
    // PDF(y-up)에서는 −θ. pushGraphicsState → translate(원점) → rotate 로
    // 글자 프레임을 회전시키고 기존 오프셋 수학을 로컬 (0,0) 기준으로 그대로 쓴다.
    const rotated = rotationDeg !== undefined && Math.abs(rotationDeg) >= ROTATION_EPSILON_DEG;
    for (const c of chars) {
      const font = resolveFont(cache, c.fontFamily, x4);
      let text = c.char;
      if (x4 !== undefined) {
        const charSet = x4.charSets.get(font);
        if (charSet !== undefined) {
          let drawable = '';
          for (const ch of [...c.char]) {
            const codePoint = ch.codePointAt(0) ?? 0;
            if (charSet.has(codePoint)) {
              drawable += ch;
              continue;
            }
            if (isInvisibleGlyph(codePoint)) continue;
            if (x4.context.missingGlyphPolicy === 'skip') continue;
            const requestedExists = cache.has(buildFontKey(c.fontFamily));
            const fontLabel = requestedExists ? c.fontFamily : `${c.fontFamily} (resolved: ${font.name})`;
            throw new Error(
              `Pdfx4: glyph missing in font "${fontLabel}" for U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`,
            );
          }
          if (drawable.length === 0) continue;
          // GSUB/shaping guard: for multi-codepoint sequences, verify fontkit layout does not emit GID 0 (.notdef).
          if ([...drawable].length >= 2) {
            const embedderFont = (font as unknown as {
              embedder?: { font?: { layout?: (s: string) => { glyphs: ReadonlyArray<{ id: number }> } } };
            }).embedder?.font;
            if (typeof embedderFont?.layout === 'function') {
              const run = embedderFont.layout(drawable);
              if (run.glyphs.some((g) => g.id === 0)) {
                if (x4.context.missingGlyphPolicy === 'skip') continue;
                const requestedExists = cache.has(buildFontKey(c.fontFamily));
                const fontLabel = requestedExists ? c.fontFamily : `${c.fontFamily} (resolved: ${font.name})`;
                throw new Error(
                  `Pdfx4: shaped glyph resolved to .notdef (GID 0) in font "${fontLabel}" for "${drawable}"`,
                );
              }
            }
          }
          text = drawable;
        }
      }
      const fontSizePt = c.fontSize * MM_TO_PT;
      const ascent = font.heightAtSize(fontSizePt, { descender: false });
      const color = emitter.color(c.color);

      const xPt = c.rect.x * MM_TO_PT;
      const yTopPt = c.rect.y * MM_TO_PT;
      const yPt = pdfHeightPt - yTopPt - ascent;

      // 합성 bold: stroke 두께를 weight에 비례시킨 연속 표현 (400 미만은 원본 그대로)
      const strokePt = (c.fontWeight - NORMAL_FONT_WEIGHT) * (fontSizePt / SYNTHETIC_BOLD_DENOMINATOR_PER_UNIT);
      const isBold = strokePt > 0;
      const isItalic = c.fontStyle === 'italic';
      const hasWidthRatio = c.widthRatio !== 1;
      const outlinePt = c.outline * MM_TO_PT;
      const hasOutline = outlinePt > 0;

      // 별색/DeviceN/등록색/오버프린트 해석 — spec이 있을 때만 해석해
      // legacy 필드 전용 호출은 byte-identical을 유지한다.
      const fillResolved = ink !== undefined && c.colorSpec !== undefined
        ? ink.inkPlan.resolveSpec(c.colorSpec)
        : undefined;
      const outlineResolved = ink !== undefined && c.outlineColorSpec !== undefined
        ? ink.inkPlan.resolveSpec(c.outlineColorSpec)
        : undefined;
      const needsRaw = (fillResolved !== undefined && !isLegacyProcessColor(fillResolved))
        || (outlineResolved !== undefined && !isLegacyProcessColor(outlineResolved));

      const rawFill: ResolvedPdfColor = fillResolved ?? { kind: 'cmyk', cmyk: c.color };
      const rawOutline: ResolvedPdfColor = outlineResolved ?? { kind: 'cmyk', cmyk: c.outlineColor };
      if (needsRaw && rawFill.kind === 'none' && (rawOutline.kind === 'none' || !hasOutline)) {
        continue;
      }

      const drawRawGlyph = (gx: number, gy: number): void => {
        const fontKey = getPageFontKey(page, font);
        const encoded = font.encodeText(text);
        page.pushOperators(
          beginText(),
          setFontAndSize(fontKey, fontSizePt),
          setTextMatrix(1, 0, 0, 1, gx, gy),
          showText(encoded),
          endText(),
        );
      };

      const emitRawStyledGlyph = (gx: number, gy: number): void => {
        const fillOp = resolvedOverprint(rawFill);
        const fillMode = resolvedOverprintMode(rawFill);

        page.pushOperators(pushGraphicsState());
        try {
          if (hasOutline) {
            // Fill `none` with an outline draws only the outline pass; outline
            // `none` draws only the fill pass — never emit a pass with a stale
            // colour left over from the other pass. Each pass gets its own
            // ExtGState so outline/fill /OPM values cannot overwrite each other.
            const outlineNone = rawOutline.kind === 'none';
            const fillNone = rawFill.kind === 'none';
            if (!outlineNone) {
              const outlineOp = resolvedOverprint(rawOutline);
              const outlineMode = resolvedOverprintMode(rawOutline);
              const outlineKnockout = resolvedExplicitKnockout(rawOutline);
              const outlineGs = buildOverprintGraphicsStateOperator(page, {
                ...(outlineOp
                  ? { strokeOverprint: true }
                  : outlineKnockout
                    ? { strokeOverprint: false, explicitKnockout: true }
                    : {}),
                ...(outlineMode !== undefined ? { overprintMode: outlineMode } : {}),
              });
              page.pushOperators(pushGraphicsState());
              try {
                if (outlineGs !== null) page.pushOperators(outlineGs);
                const outlineOps = emitStrokeColorOps(page, rawOutline, colorRegistry, { targetColorSpace, allowUnprofiledFallback });
                page.pushOperators(setLineWidth(outlinePt));
                if (outlineOps !== null) page.pushOperators(...outlineOps);
                page.pushOperators(setTextRenderingMode(TextRenderingMode.Outline));
                drawRawGlyph(gx, gy);
              } finally {
                page.pushOperators(popGraphicsState());
              }
            }
            if (!fillNone) {
              const fillOps = emitFillColorOps(page, rawFill, colorRegistry, { targetColorSpace, allowUnprofiledFallback });
              const fillKnockout = resolvedExplicitKnockout(rawFill);
              const fillGs = buildOverprintGraphicsStateOperator(page, {
                ...(fillOp
                  ? { fillOverprint: true }
                  : fillKnockout
                    ? { fillOverprint: false, explicitKnockout: true }
                    : {}),
                ...(fillMode !== undefined ? { overprintMode: fillMode } : {}),
              });
              if (fillGs !== null) page.pushOperators(fillGs);
              if (fillOps !== null) page.pushOperators(...fillOps);
              page.pushOperators(setTextRenderingMode(TextRenderingMode.Fill));
              drawRawGlyph(gx, gy);
            }
          } else if (isBold) {
            const fillOps = emitFillColorOps(page, rawFill, colorRegistry, { targetColorSpace, allowUnprofiledFallback });
            const boldKnockout = resolvedExplicitKnockout(rawFill);
            const gsOverprint = buildOverprintGraphicsStateOperator(page, {
              ...(fillOp
                ? { fillOverprint: true, strokeOverprint: true }
                : boldKnockout
                  ? { fillOverprint: false, strokeOverprint: false, explicitKnockout: true }
                  : {}),
              ...(fillMode !== undefined ? { overprintMode: fillMode } : {}),
            });
            if (gsOverprint !== null) page.pushOperators(gsOverprint);
            const strokeOps = emitStrokeColorOps(page, rawFill, colorRegistry, { targetColorSpace, allowUnprofiledFallback });
            page.pushOperators(setLineWidth(strokePt));
            if (fillOps !== null) page.pushOperators(...fillOps);
            if (strokeOps !== null) page.pushOperators(...strokeOps);
            page.pushOperators(setTextRenderingMode(TextRenderingMode.FillAndOutline));
            drawRawGlyph(gx, gy);
          } else {
            const fillOps = emitFillColorOps(page, rawFill, colorRegistry, { targetColorSpace, allowUnprofiledFallback });
            const fillKnockout = resolvedExplicitKnockout(rawFill);
            const fillGs = buildOverprintGraphicsStateOperator(page, {
              ...(fillOp
                ? { fillOverprint: true }
                : fillKnockout
                  ? { fillOverprint: false, explicitKnockout: true }
                  : {}),
              ...(fillMode !== undefined ? { overprintMode: fillMode } : {}),
            });
            if (fillGs !== null) page.pushOperators(fillGs);
            if (fillOps !== null) page.pushOperators(...fillOps);
            drawRawGlyph(gx, gy);
          }
        } finally {
          page.pushOperators(popGraphicsState());
        }
      };

      const emitStyledGlyph = (gx: number, gy: number): void => {
        if (needsRaw) {
          emitRawStyledGlyph(gx, gy);
          return;
        }
        if (hasOutline) {
          // 외곽선 2패스 — 브라우저 -webkit-text-stroke와 동일한 레이어링.
          // PDF Tr 2(FillAndStroke)는 stroke를 fill 위에 페인트하여 두꺼운 외곽선이
          // 글자 내부를 통째로 덮는다. stroke(Tr 1)를 먼저 그리고 fill(Tr 0)을
          // 나중에 올리면 stroke의 안쪽 절반이 fill로 가려져 바깥쪽 외곽선만 남는다.
          page.pushOperators(
            setLineWidth(outlinePt),
            emitter.stroke(c.outlineColor),
            setTextRenderingMode(TextRenderingMode.Outline),
          );
          drawSingleGlyph(page, font, text, gx, gy, fontSizePt, color, x4);
          page.pushOperators(setTextRenderingMode(TextRenderingMode.Fill));
          drawSingleGlyph(page, font, text, gx, gy, fontSizePt, color, x4);
        } else if (isBold) {
          // 합성 bold — stroke와 fill이 같은 색이므로 Tr 2 단일 패스로 충분하다.
          page.pushOperators(
            setLineWidth(strokePt),
            emitter.stroke(c.color),
            setTextRenderingMode(TextRenderingMode.FillAndOutline),
          );
          drawSingleGlyph(page, font, text, gx, gy, fontSizePt, color, x4);
        } else {
          drawSingleGlyph(page, font, text, gx, gy, fontSizePt, color, x4);
        }
      };

      if (rotated) {
        // 회전 + 인라인 스타일 조합 — cm 행렬 체인은 순서 의존적이므로
        // translate(원점) → rotate(−θ) 후 장평/이탤릭을 로컬 프레임에서 적용한다
        // (장평·전단은 글자 로컬 x축 기준 — 회전 뒤에 와야 글자와 함께 회전).
        page.pushOperators(
          pushGraphicsState(),
          translate(xPt, pdfHeightPt - yTopPt),
          rotateDegrees(-rotationDeg),
          ...hasWidthRatio ? [scale(c.widthRatio * WIDTH_RATIO_COMPENSATION, 1)] : [],
          ...isItalic ? [skewDegrees(0, SYNTHETIC_ITALIC_SKEW_DEGREES)] : [],
        );
        try {
          emitStyledGlyph(0, -ascent);
        } finally {
          page.pushOperators(popGraphicsState());
        }
        continue;
      }

      if (hasWidthRatio || isBold || isItalic || hasOutline) {
        page.pushOperators(
          pushGraphicsState(),
          translate(xPt, yPt),
          ...hasWidthRatio ? [scale(c.widthRatio * WIDTH_RATIO_COMPENSATION, 1)] : [],
          // 이탤릭 기울임 = 가로 전단 → pdf-lib skewDegrees의 두 번째 인자(ySkew) 사용.
          // (첫 번째 인자 xSkew는 cm 행렬의 b 성분 = 세로 전단이므로 쓰지 않는다.)
          ...isItalic ? [skewDegrees(0, SYNTHETIC_ITALIC_SKEW_DEGREES)] : [],
        );
        try {
          emitStyledGlyph(0, 0);
        } finally {
          page.pushOperators(popGraphicsState());
        }
      } else {
        if (needsRaw) {
          emitRawStyledGlyph(xPt, yPt);
        } else {
          drawSingleGlyph(page, font, text, xPt, yPt, fontSizePt, color, x4);
        }
      }
    }
  } finally {
    if (gsOp) page.pushOperators(popGraphicsState());
  }
};

const PDF_NAME_S = PDFName.of('S');
const PDF_NAME_GROUP = PDFName.of('Group');
const PDF_NAME_TRANSPARENCY = PDFName.of('Transparency');
const PDF_NAME_CA = PDFName.of('ca');
const PDF_NAME_CA_UPPER = PDFName.of('CA');
const PDF_NAME_BM = PDFName.of('BM');
const PDF_NAME_SMASK = PDFName.of('SMask');
const PDF_NAME_RESOURCES = PDFName.of('Resources');
const PDF_NAME_SUBTYPE = PDFName.of('Subtype');
const PDF_NAME_EXTGSTATE = PDFName.of('ExtGState');
const PDF_NAME_XOBJECT = PDFName.of('XObject');
const PDF_NAME_PATTERN = PDFName.of('Pattern');
const PDF_NAME_CONTENTS = PDFName.of('Contents');
const PDF_NAME_PARENT = PDFName.of('Parent');
const PDF_NAME_FILTER = PDFName.of('Filter');

const isTransparencyGroupDict = (group: PDFDict): boolean => {
  const subtype = group.lookup(PDF_NAME_S);
  return subtype instanceof PDFName && subtype.decodeText() === 'Transparency';
};

const isNonOpaqueBlendMode = (value: unknown): boolean => {
  if (value instanceof PDFName) {
    const mode = value.decodeText();
    return mode !== 'Normal' && mode !== 'Compatible';
  }
  if (value instanceof PDFArray) {
    if (value.size() === 0) return false;
    for (let i = 0; i < value.size(); i++) {
      if (isNonOpaqueBlendMode(value.lookup(i))) return true;
    }
    return false;
  }
  return true;
};

const resolvePdfValue = (doc: PDFDocument, value: unknown): unknown => {
  let current = value;
  let depth = 0;
  while (current instanceof PDFRef && depth < 32) {
    current = doc.context.lookup(current);
    depth += 1;
  }
  return current;
};

const decodeContentStream = (stream: PDFStream): Buffer => {
  if (stream instanceof PDFRawStream) {
    if (stream.dict.lookup(PDF_NAME_FILTER) !== undefined) {
      return Buffer.from(decodePDFRawStream(stream).decode());
    }
    return Buffer.from(stream.contents);
  }
  const contentStream = stream as PDFStream & { getContentsString?: () => string };
  if (typeof contentStream.getContentsString === 'function') {
    return Buffer.from(contentStream.getContentsString(), 'latin1');
  }
  return Buffer.from(stream.getContents());
};

const collectContentStreams = (
  doc: PDFDocument,
  value: unknown,
  out: PDFStream[],
  seen: Set<PDFStream>,
): void => {
  const resolved = resolvePdfValue(doc, value);
  if (resolved instanceof PDFStream) {
    if (!seen.has(resolved)) {
      seen.add(resolved);
      out.push(resolved);
    }
    return;
  }
  if (resolved instanceof PDFArray) {
    for (let i = 0; i < resolved.size(); i += 1) {
      collectContentStreams(doc, resolved.get(i), out, seen);
    }
  }
};

const lookupPageResources = (doc: PDFDocument, page: PDFPage): PDFDict | undefined => {
  const seen = new Set<PDFDict>();
  let current: PDFDict | undefined = page.node;
  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    const resourcesRaw = current.get(PDF_NAME_RESOURCES);
    if (resourcesRaw !== undefined) {
      const resources = resolvePdfValue(doc, resourcesRaw);
      if (resources instanceof PDFDict) return resources;
    }
    const parentRaw: unknown = current.get(PDF_NAME_PARENT);
    const parent: unknown = parentRaw === undefined ? undefined : resolvePdfValue(doc, parentRaw);
    current = parent instanceof PDFDict ? parent : undefined;
  }
  return undefined;
};

const extGStateDictUsesTransparency = (doc: PDFDocument, gs: PDFDict): boolean => {
  const ca = resolvePdfValue(doc, gs.get(PDF_NAME_CA));
  if (ca !== undefined && !(ca instanceof PDFNumber && ca.asNumber() >= 1)) return true;
  const caUpper = resolvePdfValue(doc, gs.get(PDF_NAME_CA_UPPER));
  if (caUpper !== undefined && !(caUpper instanceof PDFNumber && caUpper.asNumber() >= 1)) return true;
  const bm = resolvePdfValue(doc, gs.get(PDF_NAME_BM));
  if (bm !== undefined && isNonOpaqueBlendMode(bm)) return true;
  const smask = resolvePdfValue(doc, gs.get(PDF_NAME_SMASK));
  if (smask !== undefined && !(smask instanceof PDFName && smask.decodeText() === 'None')) return true;
  return false;
};

const xObjectUsesTransparency = (
  doc: PDFDocument,
  value: unknown,
  visited: Set<PDFDict>,
): boolean => {
  const resolved = resolvePdfValue(doc, value);
  const stream = resolved instanceof PDFStream ? resolved : undefined;
  const dict = stream !== undefined
    ? stream.dict
    : resolved instanceof PDFDict
      ? resolved
      : undefined;
  if (dict === undefined || visited.has(dict)) return false;
  visited.add(dict);
  const smask = resolvePdfValue(doc, dict.get(PDF_NAME_SMASK));
  if (smask !== undefined && !(smask instanceof PDFName && smask.decodeText() === 'None')) return true;
  const group = resolvePdfValue(doc, dict.get(PDF_NAME_GROUP));
  if (group instanceof PDFDict && isTransparencyGroupDict(group)) return true;
  const subtype = resolvePdfValue(doc, dict.get(PDF_NAME_SUBTYPE));
  if (
    subtype instanceof PDFName
    && subtype.decodeText() === 'Form'
    && stream !== undefined
  ) {
    const resources = resolvePdfValue(doc, dict.get(PDF_NAME_RESOURCES));
    return contentStreamUsesTransparency(
      doc,
      stream,
      resources instanceof PDFDict ? resources : undefined,
      visited,
    );
  }
  return false;
};

const patternUsesTransparency = (
  doc: PDFDocument,
  value: unknown,
  visited: Set<PDFDict>,
): boolean => {
  const resolved = resolvePdfValue(doc, value);
  if (resolved instanceof PDFDict) return false;
  if (!(resolved instanceof PDFStream)) return false;
  const dict = resolved.dict;
  if (visited.has(dict)) return false;
  visited.add(dict);
  const group = resolvePdfValue(doc, dict.get(PDF_NAME_GROUP));
  if (group instanceof PDFDict && isTransparencyGroupDict(group)) return true;
  const resources = resolvePdfValue(doc, dict.get(PDF_NAME_RESOURCES));
  return contentStreamUsesTransparency(
    doc,
    resolved,
    resources instanceof PDFDict ? resources : undefined,
    visited,
  );
};

const contentStreamUsesTransparency = (
  doc: PDFDocument,
  stream: PDFStream,
  resources: PDFDict | undefined,
  visited: Set<PDFDict>,
): boolean => {
  if (resources === undefined) return false;
  let operations: ReturnType<typeof readContentOperations>;
  try {
    operations = readContentOperations(decodeContentStream(stream));
  } catch {
    return true;
  }
  for (const op of operations) {
    if (op.kind !== 'operator') continue;
    if (op.name === 'gs') {
      const name = op.operands[0]?.kind === 'name' ? op.operands[0].value : undefined;
      if (name === undefined) continue;
      const extGStates = resolvePdfValue(doc, resources.get(PDF_NAME_EXTGSTATE));
      if (!(extGStates instanceof PDFDict)) continue;
      const gs = resolvePdfValue(doc, extGStates.get(PDFName.of(name)));
      if (gs instanceof PDFDict && extGStateDictUsesTransparency(doc, gs)) return true;
      continue;
    }
    if (op.name === 'Do') {
      const name = op.operands[0]?.kind === 'name' ? op.operands[0].value : undefined;
      if (name === undefined) continue;
      const xObjects = resolvePdfValue(doc, resources.get(PDF_NAME_XOBJECT));
      if (!(xObjects instanceof PDFDict)) continue;
      if (xObjectUsesTransparency(doc, xObjects.get(PDFName.of(name)), visited)) return true;
      continue;
    }
    if (op.name === 'scn' || op.name === 'SCN') {
      const last = op.operands[op.operands.length - 1];
      if (last?.kind !== 'name') continue;
      const patterns = resolvePdfValue(doc, resources.get(PDF_NAME_PATTERN));
      if (!(patterns instanceof PDFDict)) continue;
      if (patternUsesTransparency(doc, patterns.get(PDFName.of(last.value)), visited)) return true;
    }
  }
  return false;
};

const pageDrawnWithTransparency = async (page: PDFPage): Promise<boolean> => {
  const doc = page.doc;
  await doc.flush();
  const resources = lookupPageResources(doc, page);
  if (resources === undefined) return false;
  const contentStreams: PDFStream[] = [];
  collectContentStreams(doc, page.node.get(PDF_NAME_CONTENTS), contentStreams, new Set<PDFStream>());
  const visited = new Set<PDFDict>();
  return contentStreams.some((stream) => contentStreamUsesTransparency(doc, stream, resources, visited));
};

/**
 * 청크 PDF 문서를 생성한다 — 면 수가 `chunkPages`에 도달하면 저장·해제하고
 * 이 함수로 새로 만든다. pdf-lib은 문서 전체를 힙에 유지하므로, 청크 교체가
 * pdf-lib 측 메모리 피크의 유일한 상한 수단이다.
 *
 * @param fonts - 청크 문서에 임베드할 폰트 엔트리
 * @param x4ctx - PDF/X-4 font/glyph context (optional).
 * @returns 폰트가 임베드된 새 PDFDocument와 폰트 캐시
 * @throws 폰트 임베딩 실패 시 pdf-lib 오류가 그대로 전파된다
 */
const createChunkDocument = async (
  fonts: FontEntry[],
  x4ctx?: Pdfx4RenderContext,
): Promise<{ pdfDoc: PDFDocument; fontCache: FontCache; charSets: Map<PDFFont, ReadonlySet<number>> }> => {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(pdfLibFontkit);
  logger.log('Embedding fonts', { count: fonts.length });
  const { cache, charSets } = await embedFonts(pdfDoc, fonts, x4ctx);
  return { pdfDoc, fontCache: cache, charSets };
};

type DrawPageContentOptions = {
  pdfDoc: PDFDocument;
  page: PDFPage;
  postData: PrintPostData[];
  fontCache: FontCache;
  realImages: Map<string, RealImageInfo>;
  /** 이 면에 그릴 걸침 프레임 스니펫 (§12) */
  snippets?: PageCrossPageSnippet[];
  /** bleed 좌측 오프셋 (mm) — 콘텐츠를 bleed 박스로 1회 평행이동 (bleed > 0일 때만) */
  oxMm?: number;
  /** bleed 상단 오프셋 (mm) — @see oxMm */
  oyMm?: number;
  /** PDF/X-4 text/artwork context (optional). */
  x4?: Pdfx4TextContext;
  /** Resolved ink plan + page colour-space registry (optional). */
  ink?: PageInkContext;
};

/**
 * Pushes graphics state and a rectangular (or rotated quad) clip path onto the page.
 *
 * @param page - Target PDF page.
 * @param clipRect - Clip rectangle in page mm coordinates.
 * @param rotationDeg - Optional rotation angle in degrees around `clipRect` origin.
 * @returns Nothing.
 * @throws This function does not throw.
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
  const rotated = rotationDeg !== undefined && Math.abs(rotationDeg) >= ROTATION_EPSILON_DEG;
  if (rotated) {
    // Emit page-space polygon corners so the CTM remains identity for draw() helpers
    // that apply their own translate + rotateDegrees internally.
    const rad = rotationDeg * DEG_TO_RAD;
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

/**
 * Executes a synchronous draw callback inside an optional item clip region.
 *
 * @param page - Target PDF page.
 * @param clipRect - Optional clip rectangle in page mm coordinates.
 * @param draw - Drawing callback executed within the clip region.
 * @param rotationDeg - Optional clip rotation in degrees.
 * @returns Nothing.
 * @throws Propagates any error thrown by `draw` (after restoring graphics state).
 */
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

/**
 * Executes an async draw callback inside an optional item clip region.
 *
 * @param page - Target PDF page.
 * @param clipRect - Optional clip rectangle in page mm coordinates.
 * @param draw - Async drawing callback executed within the clip region.
 * @param rotationDeg - Optional clip rotation in degrees.
 * @returns Resolves once drawing and graphics-state restore complete.
 * @throws Propagates any error thrown by `draw` (after restoring graphics state).
 */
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

/**
 * Draws background fills for table cells and frames in pass 1.
 *
 * @param page - Target PDF page.
 * @param items - Ordered `PrintPostData` items for the current unit/page.
 * @param targetColorSpace - Optional OutputIntent colour space.
 * @param ink - Optional resolved ink plan + page colour-space registry.
 * @returns Resolves once all backgrounds are drawn.
 * @throws Propagates drawing errors from `@publix/imaging` helpers.
 */
const drawBackgroundItems = async (
  page: PDFPage,
  items: PrintPostData[],
  targetColorSpace?: PdfColorTargetSpace,
  ink?: PageInkContext,
  allowUnprofiledFallback?: boolean,
): Promise<void> => {
  for (const postItem of items) {
    const type = postItem.data.type;
    if (type === 'td') {
      const { backgroundColor, backgroundOpacity, opacity, rect, rotation, clipRect, backgroundColorSpec } = postItem as PrintPostData<TableCellData>;
      if (backgroundColor !== undefined || backgroundColorSpec !== undefined) {
        const resolvedColor = ink !== undefined && backgroundColorSpec !== undefined
          ? ink.inkPlan.resolveSpec(backgroundColorSpec)
          : undefined;
        if (resolvedColor?.kind === 'none') continue;
        if (resolvedColor === undefined && backgroundColor === undefined) continue;
        const backgroundCmyk = backgroundColor
          ?? (resolvedColor?.kind === 'cmyk' ? resolvedColor.cmyk : { c: 0, m: 0, y: 0, k: 0 });
        const effectiveBgOpacity = (backgroundOpacity ?? 1) * (opacity ?? 1);
        withItemClip(page, clipRect, () => {
          drawBackground(page, {
            color: backgroundCmyk,
            rect,
            ...(effectiveBgOpacity < 1 && { opacity: effectiveBgOpacity }),
            ...(rotation !== undefined && { rotation }),
            ...(targetColorSpace !== undefined && { targetColorSpace }),
            ...(resolvedColor !== undefined && { resolvedColor }),
            ...(ink !== undefined && { colorRegistry: ink.colorRegistry }),
            ...(allowUnprofiledFallback !== undefined && { allowUnprofiledFallback }),
          });
        }, rotation);
      }
    } else if (type === 'frame') {
      const { data: frameData, rect, backgroundColor, backgroundOpacity, opacity, rotation, clipRect, backgroundColorSpec } = postItem as PrintPostData<FrameData>;
      if ((backgroundColor !== undefined || backgroundColorSpec !== undefined) && frameData.shape !== 'line') {
        const resolvedColor = ink !== undefined && backgroundColorSpec !== undefined
          ? ink.inkPlan.resolveSpec(backgroundColorSpec)
          : undefined;
        if (resolvedColor?.kind === 'none') continue;
        if (resolvedColor === undefined && backgroundColor === undefined) continue;
        const backgroundCmyk = backgroundColor
          ?? (resolvedColor?.kind === 'cmyk' ? resolvedColor.cmyk : { c: 0, m: 0, y: 0, k: 0 });
        const effectiveBgOpacity = (backgroundOpacity ?? 1) * (opacity ?? 1);
        withItemClip(page, clipRect, () => {
          if (frameData.shape === 'ellipse') {
            drawBackground(page, {
              color: backgroundCmyk,
              rect,
              ...(effectiveBgOpacity < 1 && { opacity: effectiveBgOpacity }),
              ...(rotation !== undefined && { rotation }),
              shape: 'ellipse',
              ...(targetColorSpace !== undefined && { targetColorSpace }),
              ...(resolvedColor !== undefined && { resolvedColor }),
              ...(ink !== undefined && { colorRegistry: ink.colorRegistry }),
              ...(allowUnprofiledFallback !== undefined && { allowUnprofiledFallback }),
            });
          } else {
            const effectiveRadii = resolveEffectiveCornerRadii(frameData.borderRadius, rect.width, rect.height);
            drawBackground(page, {
              color: backgroundCmyk,
              rect,
              ...(effectiveBgOpacity < 1 && { opacity: effectiveBgOpacity }),
              ...(rotation !== undefined && { rotation }),
              ...(hasNonZeroCornerRadius(effectiveRadii) && { borderRadius: effectiveRadii }),
              ...(targetColorSpace !== undefined && { targetColorSpace }),
              ...(resolvedColor !== undefined && { resolvedColor }),
              ...(ink !== undefined && { colorRegistry: ink.colorRegistry }),
              ...(allowUnprofiledFallback !== undefined && { allowUnprofiledFallback }),
            });
          }
        }, rotation);
      }
    }
  }
};

/**
 * Overlays image items in pass 2 using snippet conversion and clipping.
 *
 * @param pdfDoc - Target chunk `PDFDocument`.
 * @param page - Target PDF page.
 * @param items - Ordered `PrintPostData` items for the current unit/page.
 * @param realImages - Map of image IDs to resolved on-disk artwork metadata.
 * @param x4 - Optional PDF/X-4 text/artwork context.
 * @param ink - Optional resolved ink plan + page colour-space registry (for image colourisation).
 * @returns Resolves once all images are overlaid.
 * @throws Propagates artwork detection, conversion, lint, or embedding errors.
 */
const drawImageItems = async (
  pdfDoc: PDFDocument,
  page: PDFPage,
  items: PrintPostData[],
  realImages: Map<string, RealImageInfo>,
  x4?: Pdfx4TextContext,
  ink?: PageInkContext,
): Promise<void> => {
  const spotProfile = x4?.context.profile ?? ink?.spotProfile;
  for (const postItem of items) {
    if (postItem.data.type !== 'image') continue;
    const { data, rect, rotation, clipBorderRadius, clipShape, opacity, clipRect, colorizeColorSpec } = postItem as PrintPostData<ImageData>;
    if (data.id === undefined) continue;
    const realInfo = realImages.get(data.id);
    if (realInfo === undefined) continue;
    const absolutePath = realInfo.absolutePath;

    logger.debug('Overlay image (lib)', {
      id: data.id,
      imagePath: absolutePath,
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      imageRect: { x: data.x ?? 0, y: data.y ?? 0, width: data.width ?? 0, height: data.height ?? 0 },
    });

    const rawClipRot = rotation !== undefined ? rotation - (data.rotation ?? 0) : undefined;
    const clipRotation = rawClipRot !== undefined && Math.abs(rawClipRot) > CLIP_ROTATION_EPSILON_DEG ? rawClipRot : undefined;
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
        ...(ink !== undefined && (ink.enableExternalArtworkSpots || colorizeColorSpec !== undefined) && { inkPlan: ink.inkPlan }),
        ...(ink !== undefined && colorizeColorSpec !== undefined && { colorizeColorSpec }),
        ...(spotProfile !== undefined && { profile: spotProfile }),
        ...(x4?.context.profile === 'pdfx1a' && { allowDeferredX1aFlatten: true }),
        ...(x4 !== undefined && {
          artwork: {
            pdfx4: {
              outputIntentProfileId: x4.context.outputIntentProfileId,
              outputIntentIccProfile: x4.context.outputIntentIccProfile,
              spotColorPolicy: x4.context.spotColorPolicy,
              profile: x4.context.profile,
              assumeSrgbForUntaggedRgb: x4.context.assumeSrgbForUntaggedRgb,
              rejectLegacyAi: x4.context.rejectLegacyAi,
              jpxPolicy: x4.context.jpxPolicy,
              allowJpxDecode: x4.context.allowJpxDecode,
              targetColorSpace: x4.context.outputIntentColorSpace,
            },
          },
        }),
      });
    }, clipRotation);
  }
};

/**
 * Draws table borders, cell diagonals, text frames, rules, lines, and frame
 * borders in pass 3.
 *
 * @param page - Target PDF page.
 * @param fontCache - Embedded font cache.
 * @param items - Ordered `PrintPostData` items for the current unit/page.
 * @param x4 - Optional PDF/X-4 text context.
 * @param ink - Optional resolved ink plan + page colour-space registry.
 * @returns Resolves once all borders, decorations, and text are drawn.
 * @throws Propagates missing-glyph or drawing helper errors.
 */
const drawBorderTextItems = async (
  page: PDFPage,
  fontCache: FontCache,
  items: PrintPostData[],
  x4?: Pdfx4TextContext,
  ink?: PageInkContext,
): Promise<void> => {
  const targetColorSpace = x4?.context.outputIntentColorSpace ?? ink?.targetColorSpace;
  const allowUnprofiledFallback = x4 === undefined;
  const resolve = (spec: PrintColorSpec | undefined): ResolvedPdfColor | undefined =>
    ink !== undefined && spec !== undefined ? ink.inkPlan.resolveSpec(spec) : undefined;
  for (const postItem of items) {
    const type = postItem.data.type;
    if (type === 'table') {
      const tablePost = postItem as PrintPostData<TableData>;
      const { borderEdges, tableRowCount, tableColCount, rotation, opacity, clipRect } = tablePost;
      if (borderEdges !== undefined && borderEdges.length > 0) {
        const edges = ink === undefined
          ? borderEdges
          : borderEdges.map((edge) => ({
              ...edge,
              ...(edge.colorSpec !== undefined && { resolvedColor: ink.inkPlan.resolveSpec(edge.colorSpec) }),
            }));
        withItemClip(page, clipRect, () => {
          drawTableBorderEdges(page, {
            edges,
            rowCount: tableRowCount ?? 0,
            colCount: tableColCount ?? 0,
            ...(rotation !== undefined && { rotation }),
            ...(opacity !== undefined && { opacity }),
            ...(targetColorSpace !== undefined && { targetColorSpace }),
            ...(ink !== undefined && { colorRegistry: ink.colorRegistry }),
            allowUnprofiledFallback,
          });
        }, rotation);
      }
    } else if (type === 'td') {
      const { diagonals, opacity, rotation, clipRect } = postItem as PrintPostData<TableCellData>;
      if (diagonals !== undefined && diagonals.length > 0) {
        const resolvedDiagonals = ink === undefined
          ? diagonals
          : diagonals.map((diag) => ({
              ...diag,
              ...(diag.colorSpec !== undefined && { resolvedColor: ink.inkPlan.resolveSpec(diag.colorSpec) }),
            }));
        withItemClip(page, clipRect, () => {
          drawDiagonals(page, {
            diagonals: resolvedDiagonals,
            ...(rotation !== undefined && { rotation }),
            ...(opacity !== undefined && { opacity }),
            ...(targetColorSpace !== undefined && { targetColorSpace }),
            ...(ink !== undefined && { colorRegistry: ink.colorRegistry }),
            allowUnprofiledFallback,
          });
        }, rotation);
      }
    } else if (type === 'text-frame') {
      const { chars, decorations, columnRules, footnoteRules, rotation, opacity, clipRect } = postItem as PrintPostData<TextFrameData>;
      withItemClip(page, clipRect, () => {
        if (chars !== undefined && chars.length > 0) {
          drawTextFrameChars(page, fontCache, chars, rotation, opacity, x4, ink);
        }
        if (decorations !== undefined && decorations.length > 0) {
          const resolvedDecorations = ink === undefined
            ? decorations
            : decorations.map((deco) => ({
                ...deco,
                ...(deco.colorSpec !== undefined && { resolvedColor: ink.inkPlan.resolveSpec(deco.colorSpec) }),
              }));
          drawTextDecorations(page, {
            decorations: resolvedDecorations,
            ...(rotation !== undefined && { rotation }),
            ...(opacity !== undefined && { opacity }),
            ...(targetColorSpace !== undefined && { targetColorSpace }),
            ...(ink !== undefined && { colorRegistry: ink.colorRegistry }),
            allowUnprofiledFallback,
          });
        }
        if (columnRules !== undefined && columnRules.length > 0) {
          const resolvedRules = ink === undefined
            ? columnRules
            : columnRules.map((rule) => ({
                ...rule,
                ...(rule.colorSpec !== undefined && { resolvedColor: ink.inkPlan.resolveSpec(rule.colorSpec) }),
              }));
          drawColumnRules(page, {
            rules: resolvedRules,
            ...(rotation !== undefined && { rotation }),
            ...(opacity !== undefined && { opacity }),
            ...(targetColorSpace !== undefined && { targetColorSpace }),
            ...(ink !== undefined && { colorRegistry: ink.colorRegistry }),
            allowUnprofiledFallback,
          });
        }
        if (footnoteRules !== undefined && footnoteRules.length > 0) {
          const resolvedFootnoteRules = ink === undefined
            ? footnoteRules
            : footnoteRules.map((rule) => ({
                ...rule,
                ...(rule.colorSpec !== undefined && { resolvedColor: ink.inkPlan.resolveSpec(rule.colorSpec) }),
              }));
          drawColumnRules(page, {
            rules: resolvedFootnoteRules,
            ...(rotation !== undefined && { rotation }),
            ...(opacity !== undefined && { opacity }),
            ...(targetColorSpace !== undefined && { targetColorSpace }),
            ...(ink !== undefined && { colorRegistry: ink.colorRegistry }),
            allowUnprofiledFallback,
          });
        }
      }, rotation);
    } else if (type === 'frame') {
      const { data, rect, color, rotation, opacity, clipRect, colorSpec } = postItem as PrintPostData<FrameData>;
      const resolvedColor = resolve(colorSpec);
      if (data.shape === 'line') {
        if ((color !== undefined || resolvedColor !== undefined) && resolvedColor?.kind !== 'none') {
          const resolved = resolveLineStyle(data.lineStyle);
          withItemClip(page, clipRect, () => {
            drawLine(page, {
              rect,
              color: color ?? FALLBACK_BLACK_CMYK,
              strokeWidth: resolved.strokeWidth,
              strokeStyle: resolved.strokeStyle,
              lineCap: resolved.lineCap,
              startArrow: resolved.startArrow,
              endArrow: resolved.endArrow,
              arrowScale: resolved.arrowScale,
              ...(rotation !== undefined && { rotation }),
              ...(opacity !== undefined && { opacity }),
              ...(targetColorSpace !== undefined && { targetColorSpace }),
              ...(resolvedColor !== undefined && { resolvedColor }),
              ...(ink !== undefined && { colorRegistry: ink.colorRegistry }),
              ...(allowUnprofiledFallback !== undefined && { allowUnprofiledFallback }),
            });
          }, rotation);
        }
        continue;
      }
      const hasBorder = (color !== undefined || resolvedColor !== undefined)
        && (data.borderTopWidth || data.borderBottomWidth || data.borderLeftWidth || data.borderRightWidth);
      if (hasBorder && resolvedColor?.kind !== 'none') {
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
              color: color ?? FALLBACK_BLACK_CMYK,
              rect,
              ...(rotation !== undefined && { rotation }),
              ...(opacity !== undefined && { opacity }),
              shape: 'ellipse',
              style: data.borderStyle ?? DEFAULT_BORDER_STYLE,
              width,
              ...(targetColorSpace !== undefined && { targetColorSpace }),
              ...(resolvedColor !== undefined && { resolvedColor }),
              ...(ink !== undefined && { colorRegistry: ink.colorRegistry }),
              ...(allowUnprofiledFallback !== undefined && { allowUnprofiledFallback }),
            });
          } else {
            const effectiveRadii = resolveEffectiveCornerRadii(data.borderRadius, rect.width, rect.height);
            drawBorder(page, {
              color: color ?? FALLBACK_BLACK_CMYK,
              rect,
              ...(rotation !== undefined && { rotation }),
              ...(opacity !== undefined && { opacity }),
              ...(hasNonZeroCornerRadius(effectiveRadii) && { borderRadius: effectiveRadii }),
              style: data.borderStyle ?? DEFAULT_BORDER_STYLE,
              width,
              ...(targetColorSpace !== undefined && { targetColorSpace }),
              ...(resolvedColor !== undefined && { resolvedColor }),
              ...(ink !== undefined && { colorRegistry: ink.colorRegistry }),
              ...(allowUnprofiledFallback !== undefined && { allowUnprofiledFallback }),
            });
          }
        }, rotation);
      }
    }
  }
};

/**
 * 메인 아이템 3패스 — 스니펫이 없을 때의 기존 경로(byte-identical)를 유지한다.
 *
 * @param options - Page drawing context and items.
 * @returns Resolves once backgrounds, images, and borders/text are drawn.
 * @throws Propagates image overlay, missing-glyph, or drawing helper errors.
 */
const drawItemsPasses = async (options: DrawPageContentOptions): Promise<void> => {
  const { pdfDoc, page, postData, fontCache, realImages, x4, ink } = options;
  await drawBackgroundItems(page, postData, x4?.context.outputIntentColorSpace, ink, x4 === undefined);
  await drawImageItems(pdfDoc, page, postData, realImages, x4, ink);
  await drawBorderTextItems(page, fontCache, postData, x4, ink);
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
 *
 * @param postData - Ordered page `PrintPostData` items.
 * @param snippets - Cross-page frame snippets targeting this page.
 * @returns Draw units sorted in ascending `z` order.
 * @throws This function does not throw.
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
 * @throws {Error} 이미지 합성, 글리프 누락(PDF/X-4 `error` 정책), 또는 그리기 헬퍼 실패 시 그대로 전파된다.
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
    try {
      await draw();
    } finally {
      if (snippet || hasOffset) page.pushOperators(popGraphicsState());
    }
  };
  for (const unit of units) await withOffset(unit.snippet, () => drawBackgroundItems(page, unit.items, options.x4?.context.outputIntentColorSpace, options.ink, options.x4 === undefined));
  for (const unit of units) await withOffset(unit.snippet, () => drawImageItems(pdfDoc, page, unit.items, realImages, options.x4, options.ink));
  for (const unit of units) await withOffset(unit.snippet, () => drawBorderTextItems(page, fontCache, unit.items, options.x4, options.ink));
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
    try {
      await draw();
    } finally {
      page.pushOperators(popGraphicsState());
    }
  };
  for (const unit of units) await withTranslate(unit, () => drawBackgroundItems(page, unit.items, options.x4?.context.outputIntentColorSpace, options.ink, options.x4 === undefined));
  for (const unit of units) await withTranslate(unit, () => drawImageItems(pdfDoc, page, unit.items, realImages, options.x4, options.ink));
  for (const unit of units) await withTranslate(unit, () => drawBorderTextItems(page, fontCache, unit.items, options.x4, options.ink));
};

/**
 * Adds hierarchical PDF document outline (bookmark) entries pointing to pages.
 *
 * @param pdfDoc - Target pdf-lib document.
 * @param outlines - Root outline node specifications.
 * @returns Nothing.
 * @throws pdf-lib context errors on invalid references.
 */
export const applyPdfOutlines = (
  pdfDoc: PDFDocument,
  outlines: readonly PdfOutlineNodeSpec[],
): void => {
  if (outlines.length === 0) return;
  const pages = pdfDoc.getPages();
  const rootRef = pdfDoc.context.nextRef();

  /**
   * Builds a linked sibling list of outline dictionary items for one tree level.
   *
   * @param nodes - Outline node specs at the current depth.
   * @param parentRef - Indirect reference of the parent outline item or root.
   * @returns First/last child refs and total visible descendant count, or `null` if no valid pages exist.
   * @throws This function does not throw.
   */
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

/**
 * Adds `/Link` `/GoTo` page annotations for cross-references.
 *
 * @param pdfDoc - Target pdf-lib document.
 * @param links - Link annotation specifications with source/target page indices.
 * @param pageOffsetsMm - Optional per-page bleed/mark origin offsets (mm).
 * @returns Nothing.
 * @throws pdf-lib context errors on invalid references.
 */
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

/**
 * 렌더 임시 PDF 파일들을 정리한다. 없는 파일(ENOENT)은 무시하고 원래 예외를
 * 가리지 않도록 정리 실패는 경고 로그만 남긴다.
 *
 * @param paths - 삭제할 임시 파일 경로 목록.
 * @returns 없음.
 * @throws This function does not throw.
 */
const cleanupRenderFiles = async (paths: readonly string[]): Promise<void> => {
  await Promise.all(paths.map((filePath) => quietUnlinkAsync(filePath)));
};

/**
 * Validates that a page's bleed dimensions are finite non-negative numbers.
 *
 * @param bleed - Bleed margins (mm) for left/top/right/bottom.
 * @param pageIndex - Zero-based rendered page index for error reporting.
 * @returns Nothing.
 * @throws {Error} When any bleed value is negative or non-finite.
 */
const assertValidBleed = (
  bleed: { left: number; top: number; right: number; bottom: number },
  pageIndex: number,
): void => {
  for (const [side, value] of Object.entries(bleed)) {
    if (!Number.isFinite(value) || value < 0) {
      throw new Error(`Invalid bleed value on page ${pageIndex}: ${side}=${value} (must be finite and >= 0)`);
    }
  }
};

/**
 * Flattens rendered page records (single pages and spread rows) into the
 * per-page `PrintPostData[]` arrays consumed by {@link resolveInkPlan}. Spread
 * rows contribute one array per slot plus one per cross-page snippet; single
 * pages contribute their `postData` plus their `crossPageSnippets` items.
 *
 * @param records - Ordered page records (`PagePostData` or `ExtractedSpreadRecord`).
 * @returns One `PrintPostData[]` per page/snippet.
 * @throws This function does not throw.
 */
export const collectPagePostDataArrays = (
  records: readonly (PagePostData | ExtractedSpreadRecord)[],
): PrintPostData[][] => {
  const out: PrintPostData[][] = [];
  for (const record of records) {
    if ('kind' in record) {
      for (const page of record.pages) out.push(page.postData);
      for (const snippet of record.crossPageSnippets) out.push(snippet.items);
      continue;
    }
    out.push(record.postData);
    for (const snippet of record.crossPageSnippets ?? []) out.push(snippet.items);
  }
  return out;
};

/**
 * 페이지 스트림을 청크 단위로 소비해 CMYK press PDF를 만든다.
 *
 * 한 면씩 소유한다(이전 면의 postData는 즉시 GC) — `chunkPages`면마다 현재
 * pdf-lib 문서를 청크 파일로 저장·해제하고 새 문서로 교체한다. 저장된 청크들은
 * 마지막에 **순수 Node xref 결합**(merge-pdfs.ts — 스트림 무가공 통합)으로
 * 합쳐진다. **청크가 1개뿐이면 병합을 거치지 않고 그 파일을 그대로 최종
 * 산출물로 쓴다** — 단일 면 문서는 병합 없이 반환된다.
 *
 * 메모리 상한 예외: 다중 청크(>1)에서 `outlines` 또는 비-PDF/X-4
 * `linkAnnotations`가 주어지면 병합 직후 `PDFDocument.load`로 최종 PDF를
 * 힙에 1회 재적재해 카탈로그/어노테이션을 추가한다.
 *
 * @param options - {@link RenderPdfOptions}
 * @returns 최종 PDF 파일 경로와 렌더된 물리 페이지 수 `pageCount` ({@link RenderPdfResult})
 * @throws 이미지 합성·저장·병합·글리프 검사·PDF/X-4 스탬프/검증 실패 시 그대로 전파된다 (임시 파일 정리 후).
 *
 * @example
 * ```ts
 * const { finalPdfPath, pageCount } = await renderPdf({ pages, fonts, realImages, outputDir });
 * // finalPdfPath — 청크가 2개 이상이면 xref 결합 산출물
 * ```
 */
export const renderPdf = async (options: RenderPdfOptions): Promise<RenderPdfResult> => {
  const { pages, fonts, realImages, outputDir } = options;
  const chunkPages = options.chunkPages !== undefined && Number.isSafeInteger(options.chunkPages) && options.chunkPages > 0
    ? options.chunkPages
    : DEFAULT_RENDER_CHUNK_PAGES;
  const pdfx = options.pdfx;
  const pdfx1a = options.pdfx1a;
  if (pdfx !== undefined && pdfx1a !== undefined) {
    throw new Error('Pdfx1a: pdfx and pdfx1a must not be combined');
  }
  if (pdfx?.jpxPolicy === 'preserve' && pdfx.allowJpxDecode !== true) {
    throw new Error(
      "jpxPolicy: 'preserve' requires allowJpxDecode: true in PDF/X-4 validation (ISO 15930-7 §6.27)",
    );
  }
  let resolvedClipBleedPt: number | undefined;
  let pdfx1aVersion: Pdfx1aVersion = DEFAULT_PDFX1A_VERSION;
  if (pdfx1a !== undefined) {
    const rawVersionEnv = process.env.PDFX1A_VERSION;
    if (pdfx1a.version !== undefined) {
      pdfx1aVersion = pdfx1a.version;
    } else if (rawVersionEnv !== undefined && rawVersionEnv.trim() !== '') {
      const trimmed = rawVersionEnv.trim();
      if (trimmed !== '2001' && trimmed !== '2003') {
        throw new Error(`Pdfx1a: PDFX1A_VERSION must be "2001" or "2003" (got "${rawVersionEnv}")`);
      }
      pdfx1aVersion = trimmed;
    }
    resolvePdfx1aVersionSpec(pdfx1aVersion);
    const { dpi, quality } = pdfx1a.flatten;
    if (!Number.isInteger(dpi) || dpi < PDFX1A_MIN_FLATTEN_DPI || dpi > PDFX1A_MAX_FLATTEN_DPI) {
      throw new Error(`Pdfx1a: flatten.dpi must be an integer in ${PDFX1A_MIN_FLATTEN_DPI}..${PDFX1A_MAX_FLATTEN_DPI}: ${dpi}`);
    }
    if (!Number.isInteger(quality) || quality < PDFX1A_MIN_FLATTEN_QUALITY || quality > PDFX1A_MAX_FLATTEN_QUALITY) {
      throw new Error(`Pdfx1a: flatten.quality must be an integer in ${PDFX1A_MIN_FLATTEN_QUALITY}..${PDFX1A_MAX_FLATTEN_QUALITY}: ${quality}`);
    }
    const envRaw = process.env.PDFX1A_FLATTEN_CLIP_BLEED_PT;
    if (pdfx1a.flatten.clipBleedPt !== undefined) {
      resolvedClipBleedPt = pdfx1a.flatten.clipBleedPt;
      if (
        !Number.isFinite(resolvedClipBleedPt)
        || resolvedClipBleedPt < MIN_FLATTEN_CLIP_BLEED_PT
        || resolvedClipBleedPt > MAX_FLATTEN_CLIP_BLEED_PT
      ) {
        throw new Error(
          `Pdfx1a: flatten.clipBleedPt must be a finite number in ${MIN_FLATTEN_CLIP_BLEED_PT}..${MAX_FLATTEN_CLIP_BLEED_PT}: ${resolvedClipBleedPt}`,
        );
      }
    } else if (envRaw !== undefined && envRaw.trim() !== '') {
      const parsed = Number(envRaw.trim());
      if (
        !Number.isFinite(parsed)
        || parsed < MIN_FLATTEN_CLIP_BLEED_PT
        || parsed > MAX_FLATTEN_CLIP_BLEED_PT
      ) {
        throw new Error(
          `Pdfx1a: PDFX1A_FLATTEN_CLIP_BLEED_PT must be a finite number in ${MIN_FLATTEN_CLIP_BLEED_PT}..${MAX_FLATTEN_CLIP_BLEED_PT}: "${envRaw}"`,
        );
      }
      resolvedClipBleedPt = parsed;
    }
  }
  const pdfxMode = pdfx ?? pdfx1a;

  let x4ctx: Pdfx4RenderContext | undefined;
  if (pdfxMode !== undefined) {
    const isPdfx1a = pdfx1a !== undefined;
    const errorPrefix = isPdfx1a ? 'Pdfx1a' : 'Pdfx4';
    if (pdfxMode.documentTitle.trim().length === 0) throw new Error(`${errorPrefix}: documentTitle must not be empty`);
    const iccProfileCopy = new Uint8Array(pdfxMode.outputIntent.iccProfile);
    let copiedOutputIntent = { ...pdfxMode.outputIntent, iccProfile: iccProfileCopy };
    let outputIntentColorSpace: OutputIntentColorSpace = 'CMYK';
    if (isPdfx1a) {
      assertValidPdfx1aOutputIntent(copiedOutputIntent, pdfx1aVersion);
    } else {
      const iccInfo = assertValidPdfx4OutputIntent(copiedOutputIntent);
      const resolvedColorSpace = copiedOutputIntent.colorSpace
        ?? outputIntentColorSpaceFromIcc(iccInfo.colorSpace);
      if (resolvedColorSpace === undefined) {
        throw new Error(`Pdfx4: unsupported OutputIntent ICC colour space "${iccInfo.colorSpace}"`);
      }
      outputIntentColorSpace = resolvedColorSpace;
      copiedOutputIntent = { ...copiedOutputIntent, colorSpace: resolvedColorSpace };
      if (outputIntentColorSpace !== 'CMYK') {
        throw new Error(
          `Pdfx4: ICC conversion from DeviceCMYK vector colours to ${outputIntentColorSpace} OutputIntent is not implemented; refusing unprofiled approximation`,
        );
      }
    }
    x4ctx = {
      options: { ...pdfxMode, outputIntent: copiedOutputIntent },
      profile: isPdfx1a ? 'pdfx1a' : 'pdfx4',
      outputIntentProfileId: getIccProfileId(iccProfileCopy),
      outputIntentIccProfile: iccProfileCopy,
      outputIntentColorSpace,
      conformance: pdfx?.conformance ?? 'PDF/X-4',
      ...(pdfx?.externalProfileRef !== undefined && { externalProfileRef: pdfx.externalProfileRef }),
      spotColorPolicy: pdfxMode.spotColorPolicy ?? 'convert-to-process',
      missingGlyphPolicy: pdfxMode.missingGlyphPolicy ?? 'error',
      missingFontPolicy: pdfx?.missingFontPolicy ?? pdfx1a?.missingFontPolicy ?? 'fallback',
      // renderPdf intentionally defaults untagged RGB to sRGB ICC -> OutputIntent
      // CMYK (with R-ARTWORK-UNTAGGED-RGB warning), unlike the low-level
      // image-to-pdf/psd-tiff parsers whose default is false (fail-closed).
      assumeSrgbForUntaggedRgb: (pdfx?.assumeSrgbForUntaggedRgb ?? pdfx1a?.assumeSrgbForUntaggedRgb) ?? true,
      rejectLegacyAi: (pdfx?.rejectLegacyAi ?? pdfx1a?.rejectLegacyAi) ?? false,
      jpxPolicy: pdfx?.jpxPolicy ?? 'reencode',
      allowJpxDecode: pdfx?.allowJpxDecode === true,
      nextFontTag: deriveFontTagOffset(pdfxMode.documentKey ?? pdfxMode.documentTitle),
      warnedMissingFonts: new Set<string>(),
    };
  }

  // Ink plan resolution — use the caller-supplied plan when present (streaming
  // preserved); otherwise materialize pages once and resolve a plan up front.
  let inkPlan = options.inkPlan;
  let pageRecords: AsyncIterable<PagePostData | ExtractedSpreadRecord> = pages;
  if (inkPlan === undefined) {
    const materialized: (PagePostData | ExtractedSpreadRecord)[] = [];
    for await (const pageData of pages) materialized.push(pageData);
    const spotColorPolicy: 'preserve' | 'convert-to-process' = pdfxMode !== undefined
      ? (pdfx?.spotColorPolicy ?? pdfx1a?.spotColorPolicy ?? 'convert-to-process')
      : 'preserve';
    const pdfStandard = pdfx1a !== undefined ? 'PDFX1A' : pdfx !== undefined ? 'PDFX4' : 'NONE';
    const pagePostDataArrays = collectPagePostDataArrays(materialized);
    const placedArtworks = await collectPlacedArtworks({
      pages: pagePostDataArrays,
      enableExternalArtworkSpots: options.enableExternalArtworkSpots === true,
      realImages,
    });
    const resolvePlan = (iccPath?: string): Promise<ResolvedInkPlan> => resolveInkPlan({
      pages: pagePostDataArrays,
      ...(placedArtworks.length > 0 && { placedArtworks }),
      ...(options.inkManager !== undefined && { inkManager: options.inkManager }),
      spotColorPolicy,
      pdfStandard,
      ...(iccPath !== undefined && { outputIntentIccPath: iccPath }),
    });
    inkPlan = x4ctx !== undefined
      ? await runWithIccProfilePath(x4ctx.outputIntentIccProfile, resolvePlan)
      : await resolvePlan();
    pageRecords = (async function* () {
      for (const pageData of materialized) yield pageData;
    })();
  }

  await mkdir(outputDir, { recursive: true });

  let { pdfDoc, fontCache, charSets } = await createChunkDocument(fonts, x4ctx);
  const spotProfile: 'pdfx4' | 'pdfx1a' = pdfx1a !== undefined ? 'pdfx1a' : 'pdfx4';
  const createColorSpaceFactoryForDoc = (doc: PDFDocument) => createPdfColorSpaceFactory(doc, {
    ...(inkPlan !== undefined && { printingOrder: inkPlan.printingOrder, solidities: inkPlan.solidities }),
    profile: spotProfile,
  });
  let colorSpaceFactory = createColorSpaceFactoryForDoc(pdfDoc);
  const chunkPaths: string[] = [];
  let chunkPageIndex = 0;
  let totalPageIndex = 0;
  const renderId = randomUUID();
  const outputPath = path.join(outputDir, `step4-final-lib-${renderId}.pdf`);
  let handoffComplete = false;

  const pageOffsetsMm = new Map<number, { oxMm: number; oyMm: number }>();

  /**
   * 현재 청크 문서를 파일로 저장하고 청크 경로 목록에 추가한다.
   *
   * `useObjectStreams: false`는 **결합기 계약**이다 — mergePdfs의 순수 Node
   * xref 결합은 클래식 xref 테이블·전 객체 최상위(gen 0) 형식의 청크만
   * 받는다 (객체 스트림/xref 스트림 거부).
   *
   * @returns 없음
   * @throws pdf-lib 저장 또는 파일 쓰기 실패 시 그대로 전파된다
   */
  const flushChunk = async (): Promise<void> => {
    const chunkPath = path.join(outputDir, `step4-chunk-${renderId}-${chunkPaths.length}.pdf`);
    chunkPaths.push(chunkPath);
    await pdfDoc.flush();
    normalizeEmbeddedCidType0Fonts(pdfDoc);
    const pdfBytes = await pdfDoc.save({ useObjectStreams: false });
    await writeFile(chunkPath, pdfBytes);
  };

  try {
    // 페이지 스트림을 한 면씩 소비한다 — 이전 면의 postData는 이터레이션이
    // 넘어가는 즉시 참조가 끊겨 GC 대상이 된다 (동시 생존 = 현재 면 1개분).
    for await (const pageData of pageRecords) {
      // 청크 가득 — 저장 후 새 pdf-lib 문서로 교체. 저장된 청크의 객체 그래프는
      // 즉시 GC 대상이 되어, pdf-lib 최종 문서의 피크가 청크 크기로 상한된다.
      if (chunkPageIndex >= chunkPages) {
        await flushChunk();
        ({ pdfDoc, fontCache, charSets } = await createChunkDocument(fonts, x4ctx));
        colorSpaceFactory = createColorSpaceFactoryForDoc(pdfDoc);
        chunkPageIndex = 0;
      }
      const bleed = pageData.bleedMm;
      assertValidBleed(bleed, totalPageIndex);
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
      const ink: PageInkContext | undefined = inkPlan !== undefined
        ? {
            inkPlan,
            colorRegistry: createPdfColorSpaceRegistry(page, {
              factory: colorSpaceFactory,
              printingOrder: inkPlan.printingOrder,
              solidities: inkPlan.solidities,
            }),
            targetColorSpace: x4ctx?.outputIntentColorSpace ?? 'CMYK',
            spotProfile,
            enableExternalArtworkSpots: options.enableExternalArtworkSpots === true,
          }
        : undefined;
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
      } else if (x4ctx !== undefined) {
        page.setTrimBox(0, 0, mediaBoxW, mediaBoxH);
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
          ...(x4ctx !== undefined ? { x4: { context: x4ctx, charSets } } : {}),
          ...(ink !== undefined ? { ink } : {}),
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
          ...(x4ctx !== undefined ? { x4: { context: x4ctx, charSets } } : {}),
          ...(ink !== undefined ? { ink } : {}),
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
          ...(x4ctx !== undefined && { targetColorSpace: x4ctx.outputIntentColorSpace }),
          ...(options.printMarks?.useRegistrationColorSpace === true && { useRegistrationColorSpace: true }),
          ...(ink?.colorRegistry !== undefined && { colorRegistry: ink.colorRegistry }),
          profile: spotProfile,
        });
      }
      const pageHasDrawnTransparency = x4ctx !== undefined
        && x4ctx.profile === 'pdfx4'
        && page.node.get(PDF_NAME_GROUP) === undefined
        ? await pageDrawnWithTransparency(page)
        : false;
      if (
        x4ctx !== undefined
        && x4ctx.profile === 'pdfx4'
        && page.node.get(PDF_NAME_GROUP) === undefined
        && pageHasDrawnTransparency
      ) {
        const groupCsName = x4ctx.outputIntentColorSpace === 'Gray'
          ? 'DeviceGray'
          : x4ctx.outputIntentColorSpace === 'RGB'
            ? 'DeviceRGB'
            : 'DeviceCMYK';
        const groupDict = pdfDoc.context.obj({
          Type: PDFName.of('Group'),
          S: PDF_NAME_TRANSPARENCY,
          CS: PDFName.of(groupCsName),
        });
        page.node.set(PDF_NAME_GROUP, groupDict);
      }
      if (x4ctx !== undefined) {
        // pdf-lib may materialize an empty /Annots [] on a page; remove it in PDF/X-4 mode.
        const annots = page.node.Annots();
        if (annots !== undefined && annots.size() === 0) page.node.delete(PDFName.of('Annots'));
      }
      chunkPageIndex++;
      totalPageIndex++;
    }
    if (totalPageIndex === 0 && x4ctx !== undefined) {
      throw new Error(`${x4ctx.profile === 'pdfx1a' ? 'Pdfx1a' : 'Pdfx4'}: cannot render an empty 0-page document`);
    }
    const rawLinkAnnotations = options.linkAnnotations;
    const linkAnnotations = x4ctx === undefined ? rawLinkAnnotations : undefined;
    if (x4ctx !== undefined && rawLinkAnnotations !== undefined && rawLinkAnnotations.length > 0) {
      const modeLabel = x4ctx.profile === 'pdfx1a'
        ? `${resolvePdfx1aVersionSpec(pdfx1aVersion).label} (${pdfx1aVersion === '2003' ? 'ISO 15930-4' : 'ISO 15930-1'})`
        : 'PDF/X-4 mode (ISO 15930-7 §6.17/§6.18)';
      logger.warn(`Omitting link annotations in ${modeLabel}`, {
        count: rawLinkAnnotations.length,
      });
    }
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

    const [singleChunkPath] = chunkPaths;
    if (singleChunkPath !== undefined && chunkPaths.length === 1) {
      // 단일 청크 — 결합 없이 기존 산출물을 그대로 쓴다 (종전과 동일한 결과).
      await rename(singleChunkPath, outputPath);
    } else {
      // 다중 청크 — 순수 Node xref 결합으로 합친 후 청크 임시 파일을 정리한다.
      await mergePdfs({ inputPaths: chunkPaths, outputPath });
      await cleanupRenderFiles(chunkPaths);
      if (hasLinkAnnots || hasOutlines) {
        const mergedBytes = await readFile(outputPath);
        const mergedDoc = await PDFDocument.load(mergedBytes, { updateMetadata: false });
        if (linkAnnotations !== undefined && linkAnnotations.length > 0) {
          applyPdfLinkAnnotations(mergedDoc, linkAnnotations, pageOffsetsMm);
        }
        if (outlines !== undefined && outlines.length > 0) {
          applyPdfOutlines(mergedDoc, outlines);
        }
        const updatedBytes = await mergedDoc.save({ useObjectStreams: false });
        await writeFile(outputPath, updatedBytes);
      }
    }

    if (x4ctx !== undefined && pdfx1a !== undefined) {
      const flatPath = path.join(outputDir, `step4-flat-${renderId}.pdf`);
      const stampedPath = path.join(outputDir, `step4-final-pdfx1a-${renderId}.pdf`);
      try {
        await flattenPdf(outputPath, flatPath, {
          dpi: pdfx1a.flatten.dpi,
          quality: pdfx1a.flatten.quality,
          iccProfile: x4ctx.outputIntentIccProfile,
          spotColorPolicy: x4ctx.spotColorPolicy,
          ...(resolvedClipBleedPt !== undefined && { clipBleedPt: resolvedClipBleedPt }),
          timeoutMs: PDFX1A_FLATTEN_TIMEOUT_MS,
        });
        const stampedAt = new Date();
        await stampPdfx1a({
          inputPath: flatPath,
          outputPath: stampedPath,
          outputIntent: x4ctx.options.outputIntent,
          documentTitle: x4ctx.options.documentTitle,
          producer: PDFX4_PRODUCER,
          creator: PDFX4_CREATOR_TOOL,
          stampedAt,
          ...(pdfx1aVersion !== DEFAULT_PDFX1A_VERSION && { version: pdfx1aVersion }),
        });
        const validateOpts = {
          ...(pdfx1a.spotColorPolicy === 'preserve' && { spotColorPolicy: 'preserve' as const }),
          ...(pdfx1a.qpdfCheck !== undefined && { qpdfCheck: pdfx1a.qpdfCheck }),
          ...(pdfx1aVersion !== DEFAULT_PDFX1A_VERSION && { version: pdfx1aVersion }),
        };
        const report = await validatePdfx1a(
          stampedPath,
          Object.keys(validateOpts).length > 0 ? validateOpts : undefined,
        );
        if (!report.passed) throw new Error(formatPdfx1aViolations(report.violations));
        logger.log('pdf-lib PDF/X-1a saved', { path: stampedPath, pages: totalPageIndex, chunks: chunkPaths.length });
        handoffComplete = true;
        return { finalPdfPath: stampedPath, pageCount: totalPageIndex };
      } catch (error) {
        await cleanupRenderFiles([stampedPath]);
        throw error;
      } finally {
        await cleanupRenderFiles(handoffComplete ? [flatPath, outputPath] : [flatPath]);
      }
    } else if (x4ctx !== undefined) {
      const dedupedPath = path.join(outputDir, `step4-final-dedup-${renderId}.pdf`);
      const stampedPath = path.join(outputDir, `step4-final-pdfx4-${renderId}.pdf`);
      try {
        await deduplicateIccStreams({
          inputPath: outputPath,
          outputPath: dedupedPath,
          outputIntentProfileId: x4ctx.outputIntentProfileId,
        });
        const stampedAt = new Date();
        const xmpMetadata = buildPdfx4XmpMetadata({
          title: x4ctx.options.documentTitle,
          producer: PDFX4_PRODUCER,
          creatorTool: PDFX4_CREATOR_TOOL,
          documentId: createPdfx4DocumentId(x4ctx.options.documentKey),
          createdAt: stampedAt,
          gtsPdfxVersion: x4ctx.conformance,
        });
        await stampPdfx4({
          inputPath: dedupedPath,
          outputPath: stampedPath,
          xmpMetadata,
          outputIntent: x4ctx.options.outputIntent,
          producer: PDFX4_PRODUCER,
          stampedAt,
          conformance: x4ctx.conformance,
          ...(x4ctx.externalProfileRef !== undefined && { externalProfileRef: x4ctx.externalProfileRef }),
        });
        const validateOpts = {
          ...(x4ctx.spotColorPolicy === 'preserve' && { spotColorPolicy: 'preserve' as const }),
          ...(x4ctx.options.qpdfCheck !== undefined && { qpdfCheck: x4ctx.options.qpdfCheck }),
          ...(x4ctx.allowJpxDecode && { allowJpxDecode: true }),
        };
        const report = await validatePdfx4(
          stampedPath,
          Object.keys(validateOpts).length > 0 ? validateOpts : undefined,
        );
        if (!report.passed) throw new Error(formatPdfx4Violations(report.violations));
        logger.log('pdf-lib PDF/X-4 saved', { path: stampedPath, pages: totalPageIndex, chunks: chunkPaths.length });
        handoffComplete = true;
        return { finalPdfPath: stampedPath, pageCount: totalPageIndex };
      } catch (error) {
        await cleanupRenderFiles([stampedPath]);
        throw error;
      } finally {
        await cleanupRenderFiles(handoffComplete ? [dedupedPath, outputPath] : [dedupedPath]);
      }
    }

    logger.log('pdf-lib PDF saved', { path: outputPath, pages: totalPageIndex, chunks: chunkPaths.length });
    handoffComplete = true;
    return { finalPdfPath: outputPath, pageCount: totalPageIndex };
  } finally {
    if (!handoffComplete) {
      await cleanupRenderFiles([...chunkPaths, outputPath]);
    }
  }
};
