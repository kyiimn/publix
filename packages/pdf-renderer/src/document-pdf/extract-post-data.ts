import { createLogger } from '@publix/core';
import {
  PageEngine,
  DocumentEngine,
  FontLoaderEngineImpl,
  ColorRegistryEngineImpl,
  normalizeDocumentData,
  resolvePageEffectiveNumbers,
  resolveEffectiveBleed,
  buildRowTable,
  collectTocEntryLinkRects,
  collectCrossReferenceLinkRects,
  resolveTocOutlineNodes,
  type DocumentData,
  type PageData,
  type PrintPostData,
  type CMYKColorSet,
  type Font,
  type BookDocumentRuntimeContext,
  type BookCrossRefContext,
  type CrossPagePrintSnippet,
  type RowPageEntry,
  type TocEntryLinkRect,
} from 'layout-element/engine';
import type { PdfLinkAnnotationSpec, PdfOutlineNodeSpec } from './render-pdf.js';
import type { FontEntry } from './types.js';
import { collectPageImageNodes } from './inline-images.js';

const logger = createLogger('ExtractPostData');

const DATA_URI_PREFIX = 'data:';

/** bleed 상하값 경고 임계값(mm) — §4.5 편집 표시 계약과 동일. */
const BLEED_EDGE_WARN_MM = 15;

/** 한 면의 유효 bleed를 해석하고, 상하값이 임계값을 넘으면 경고한다 (M-3-2). */
const resolveBleedWithWarn = (page: PageData): BleedMm => {
  const bleed = resolveEffectiveBleed(page);
  if (bleed.top > BLEED_EDGE_WARN_MM || bleed.bottom > BLEED_EDGE_WARN_MM) {
    logger.warn('page bleed top/bottom exceeds 15mm — band may collide across spread rows', {
      top: bleed.top,
      bottom: bleed.bottom,
    });
  }
  return bleed;
};

export type ExtractPostDataOptions = {
  documentData: DocumentData;
  fonts: FontEntry[];
  colorSet: CMYKColorSet;
  /** 북 런타임 컨텍스트(페이지 번호·전체 쪽수·챕터 번호·명명 목록 시드). omit-when-undefined. */
  bookContext?: BookDocumentRuntimeContext;
  /** 북 상호 참조 컨텍스트(타 문서 참조 해석). omit-when-undefined. */
  bookCrossRefContext?: BookCrossRefContext;
};

/** 이 면에 그릴 걸침 프레임 스니펫 배치 (§12). */
export type PageCrossPageSnippet = {
  frameId: string;
  widthMm: number;
  heightMm: number;
  rotationDeg?: number;
  /** 렌더 z-순서 — 메인 아이템과의 z 병합(D-12 패리티)에 사용 */
  zIndex: number;
  /** 소유 면 로컬 → 이 면 로컬 평행이동(mm) */
  deltaXMm: number;
  deltaYMm: number;
  /** 소유 면 로컬 좌표의 일반 printPostData */
  items: PrintPostData[];
};

/** 면의 유효 bleed 4면 (mm) — `resolveEffectiveBleed` 산출값. 4면 전부 0이면 전부 0. */
export type BleedMm = { left: number; top: number; right: number; bottom: number };

/** 단일 페이지의 인쇄 데이터 (페이지 치수 + 요소별 렌더링 정보). */
export type PagePostData = {
  widthMm: number;
  heightMm: number;
  /** 유효 bleed 4면 (mm) — pages 모드에서 페이지 박스·오프셋 계산의 단일 소스 */
  bleedMm: BleedMm;
  postData: PrintPostData[];
  /** 이 면에 그릴 걸침 프레임 스니펫 (없으면 생략 — 비걸침 문서 byte-identical) */
  crossPageSnippets?: PageCrossPageSnippet[];
};

type NamedListStateMap = NonNullable<BookDocumentRuntimeContext['initialNamedListSeeds']>;
type NoteSeedMap = NonNullable<BookDocumentRuntimeContext['initialNoteSeeds']>;

export type ExtractPostDataResult = {
  pages: AsyncIterable<PagePostData | ExtractedSpreadRecord>;
  linkAnnotations?: PdfLinkAnnotationSpec[];
  outlines?: PdfOutlineNodeSpec[];
  /** 북 연속(`continueAcrossBook`) 명명 목록의 최종 카운터 상태. omit-when-empty. */
  finalNamedListStates?: NamedListStateMap;
  /** 북 연속 각주/미주 다음 번호 시드. omit-when-empty. */
  finalNoteSeeds?: NoteSeedMap;
  /** 이 추출 결과가 방출하는 레코드 수(페이지 모드=페이지 수, 스프레드 모드=행 수). */
  emittedPageCount: number;
};

/**
 * spreads 출력 모드의 행 레코드 (§6.1).
 *
 * 출력 모드가 `'spreads'`면 스트림은 **행당 1레코드**를 yield 한다. 행은
 * `buildRowTable`(layout-element engine)로 그룹화하며, 내부(스프레드 인접)
 * 경계는 접힘이므로 bleed를 0으로 클램프한 뒤 바깥 bleed만 행 박스에 반영한다.
 *
 * @property kind - 판별자 ('spread')
 * @property widthMm - 행 trim 폭 합 (Σ 페이지 trim 폭)
 * @property heightMm - 행 내 최대 trim 높이
 * @property bleedMm - 행 박스의 바깥 bleed (좌=첫 페이지·우=끝 페이지·상하=max)
 * @property pages - 행 순서(슬롯)로 이어 붙인 페이지들 (origin·클램프 bleed·postData)
 * @property crossPageSnippets - 소유 면 복사본 1개씩 (중복 배치 금지, §6.3)
 * @property pageNumbers - 행에 속한 논리 페이지 번호 배열 (Phase 2 선택 메타)
 */
export type ExtractedSpreadRecord = {
  kind: 'spread';
  widthMm: number;
  heightMm: number;
  bleedMm: BleedMm;
  pages: Array<{
    /** 행 로컬 X 좌표 (`RowPageEntry.leftMm`) */
    originXMm: number;
    /** 내부 경계를 0으로 클램프한 유효 bleed (행 계산에는 쓰지 않는다) */
    bleedMm: BleedMm;
    postData: PrintPostData[];
  }>;
  crossPageSnippets: PageCrossPageSnippet[];
  pageNumbers: number[];
};

/**
 * 페이지 데이터와 그 면을 구축한 PageEngine의 묶음 (문서 순서 보존).
 *
 * 파이프라인 전 단계에서 면 단위 엔진과 면 데이터를 함께 운반해,
 * 추출 시점에 인덱스 접근 없이 1:1 대응을 보장한다.
 *
 * @property page - 정규화된 면 데이터 (치수·children의 단일 소스)
 * @property engine - `page`로 구축되어 DocumentEngine에 편입된 페이지 엔진 (printPostData 추출 소스)
 */
type BuiltPage = {
  page: PageData;
  engine: PageEngine;
};

/**
 * 면의 인라인 이미지 data URI(base64 문자열)를 폐기한다.
 *
 * 엔진은 `layout()` 시점에 이미 RGBA로 디코드했고, 이후 파이프라인
 * (문서 레벨 스레드 분배·printPostData 추출)은 url을 다시 읽지 않는다.
 * ImageData 객체를 문서와 엔진이 공유하므로 한 번의 변이로 모든 참조에서
 * 문자열이 즉시 GC 대상이 된다 — 면별 폐기로 base64 체류가 면 1개분으로 묶인다.
 * 이 변이로 입력 documentData는 소비 상태가 되므로 호출부는 원본을 재사용하지 않는다.
 *
 * @param page - layout이 완료된 면 데이터
 * @returns 없음
 */
const releaseInlinedImageUris = (page: PageData): void => {
  for (const image of collectPageImageNodes(page)) {
    if (image.url !== undefined && image.url.startsWith(DATA_URI_PREFIX)) {
      image.url = '';
    }
  }
};

/**
 * 빌드된 면들을 지연 열거하는 페이지 스트림을 만든다.
 *
 * 각 면은 yield 직전에 배열에서 참조가 해제되므로, 소비자가 해당 면의
 * printPostData를 처리하는 동안 이전 면들의 엔진·데이터가 GC 대상이 된다
 * (동시 생존 = 현재 면의 엔진·postData 1개분). 모듈 레벨 함수로 분리한 이유는
 * 스트림이 `extractPostData` 스코프의 doc/docEngine/fontLoader를 클로저로
 * 캡처하지 않게 하여, 반환 시점에 그 참조들이 전부 정리되게 하는 것이다.
 *
 * @param builtPages - 빌드된 면 배열 (스트림이 소진하며 참조를 해제한다)
 * @param snippetsByPage - 유효 면 번호 → 걸침 프레임 인쇄 스니펫 매핑
 * @param pageNumbers - `builtPages`와 인덱스 정렬된 유효 면 번호 배열
 * @returns 페이지 순서를 보존한 PagePostData 비동기 제너레이터
 */
const createPageStream = (
  builtPages: (BuiltPage | undefined)[],
  snippetsByPage: Map<number, PageCrossPageSnippet[]>,
  pageNumbers: number[],
): AsyncGenerator<PagePostData> =>
  (async function* pageStream(): AsyncGenerator<PagePostData> {
    for (let index = 0; index < builtPages.length; index++) {
      let built: BuiltPage | undefined = builtPages[index];
      const pageNumber = pageNumbers[index];
      if (built === undefined || pageNumber === undefined) continue;
      // yield 전 참조 해제 — 소비자가 이 면을 처리하는 동안 엔진이 GC 대상이 된다
      builtPages[index] = undefined;
      const snippets = snippetsByPage.get(pageNumber);
      const pagePost: PagePostData = {
        widthMm: built.page.width,
        heightMm: built.page.height,
        bleedMm: resolveBleedWithWarn(built.page),
        postData: built.engine.printPostData,
        ...(snippets && snippets.length > 0 ? { crossPageSnippets: snippets } : {}),
      };
      built = undefined;
      yield pagePost;
    }
  })();

/**
 * spreads 모드의 행별 지연 열거 스트림을 만든다 (§6.1).
 *
 * `buildRowTable`로 행·슬롯을 산출한 뒤 행 단위로 그룹화해, 행당 1레코드를
 * yield 한다. 내부(스프레드 인접) 경계는 접힘이므로 `resolveEffectiveBleed`가
 * bleed를 0으로 클램프하고, 행 박스는 바깥 bleed(좌=첫·우=끝·상하=max)만 쓴다.
 * 스니펫은 소유 면 복사본 1개만 남겨 중복 배치를 막는다(§6.3).
 *
 * @param builtPages - 빌드된 면 배열 (행을 소진하며 참조를 해제한다)
 * @param rawSnippets - 걸침 프레임 스니펫 원본 (소유 면 번호 포함)
 * @param doc - 정규화된 문서 데이터 (spread·slotMode·기본 스타일 소스)
 * @returns 행 순서를 보존한 ExtractedSpreadRecord 비동기 제너레이터
 */
const createSpreadStream = (
  builtPages: (BuiltPage | undefined)[],
  rawSnippets: CrossPagePrintSnippet[],
  table: Map<number, RowPageEntry>,
): AsyncGenerator<ExtractedSpreadRecord> =>
  (async function* spreadStream(): AsyncGenerator<ExtractedSpreadRecord> {
    const rows = new Map<number, RowPageEntry[]>();
    for (const entry of table.values()) {
      const list = rows.get(entry.row) ?? [];
      list.push(entry);
      rows.set(entry.row, list);
    }

    for (const row of [...rows.keys()].sort((a, b) => a - b)) {
      const entries = (rows.get(row) ?? []).sort((a, b) => a.pos - b.pos);
      const first = entries[0];
      const last = entries[entries.length - 1];
      if (!first || !last) continue;

      // 행 trim 폭 = 우측 끝(Σ trim 폭) — 표준 간행물은 동일 크기 전제.
      const widthMm = last.leftMm + last.widthMm;
      const heightMm = Math.max(...entries.map((e) => e.heightMm));
      // 행 내 trim 높이가 서로 다르면 warn (§6.1 행 불변식 — 1차는 상단 정렬 + 최대 높이).
      if (entries.some((e) => e.heightMm !== heightMm)) {
        logger.warn('spread row has differing trim heights — using max (top-aligned)', { row, heightMm });
      }

      // 행 바깥 bleed: 좌=첫 페이지·우=끝 페이지·상하=max (값 불일치 시 warn).
      const rawBleeds = entries.map((e) => resolveBleedWithWarn(e.pageData));
      const topMax = Math.max(...rawBleeds.map((b) => b.top));
      const bottomMax = Math.max(...rawBleeds.map((b) => b.bottom));
      if (rawBleeds.some((b) => b.top !== topMax) || rawBleeds.some((b) => b.bottom !== bottomMax)) {
        logger.warn('spread row has differing top/bottom bleed — using max', { row, topMax, bottomMax });
      }
      const rowBleed: BleedMm = {
        left: rawBleeds[0]?.left ?? 0,
        right: rawBleeds[rawBleeds.length - 1]?.right ?? 0,
        top: topMax,
        bottom: bottomMax,
      };

      // 페이지별 postData + 내부 bleed 클램프(접힘 → 0).
      const pages = entries.map((entry, i) => {
        const built = builtPages[entry.pageIndex];
        if (built === undefined) {
          throw new Error(`Missing built page at index ${String(entry.pageIndex)} for spread row ${String(row)}`);
        }
        const innerEdges: ('left' | 'right')[] = [];
        if (i > 0) innerEdges.push('left');
        if (i < entries.length - 1) innerEdges.push('right');
        const clamped = resolveEffectiveBleed(entry.pageData, { spreadsMode: true, innerEdges });
        return {
          originXMm: entry.leftMm,
          bleedMm: clamped,
          postData: built.engine.printPostData,
        };
      });

      // 스니펫 — 소유 면 복사본 1개만(§6.3). deltaXMm = 소유 면 행 로컬 X.
      const crossPageSnippets: PageCrossPageSnippet[] = [];
      for (const snippet of rawSnippets) {
        const ownerEntry = table.get(snippet.ownerPageNumber);
        if (!ownerEntry || ownerEntry.row !== row) continue;
        crossPageSnippets.push({
          frameId: snippet.frameId,
          widthMm: snippet.widthMm,
          heightMm: snippet.heightMm,
          ...(snippet.rotationDeg !== undefined ? { rotationDeg: snippet.rotationDeg } : {}),
          zIndex: snippet.zIndex,
          deltaXMm: ownerEntry.leftMm,
          deltaYMm: 0,
          items: snippet.items,
        });
      }

      const record: ExtractedSpreadRecord = {
        kind: 'spread',
        widthMm,
        heightMm,
        bleedMm: rowBleed,
        pages,
        crossPageSnippets,
        pageNumbers: entries.map((e) => e.pageNumber),
      };

      // 이 행의 면 엔진 참조를 해제한다 (소비 파이프라인 메모리 상한).
      for (const entry of entries) {
        builtPages[entry.pageIndex] = undefined;
      }
      yield record;
    }
  })();

type LinkRectGroup = {
  sourcePageIndex: number;
  rects: { absLeft: number; absTop: number; absWidth: number; absHeight: number }[];
  targetPageIndex: number;
  targetDocumentId?: string;
};

/** 페이지별 rect 그룹을 `/Link /GoTo` 어노테이션으로 평탄화한다 (목차·상호 참조 공용 단일 매퍼). */
const linkRectsToAnnotations = (
  groups: readonly LinkRectGroup[],
): PdfLinkAnnotationSpec[] => {
  const links: PdfLinkAnnotationSpec[] = [];
  for (const g of groups) {
    for (const rect of g.rects) {
      links.push({
        sourcePageIndex: g.sourcePageIndex,
        rectMm: { x: rect.absLeft, y: rect.absTop, width: rect.absWidth, height: rect.absHeight },
        targetPageIndex: g.targetPageIndex,
        ...(g.targetDocumentId !== undefined && { targetDocumentId: g.targetDocumentId }),
      });
    }
  }
  return links;
};

const extractCrossRefLinkAnnotations = (
  doc: DocumentData,
  docEngine: DocumentEngine,
  bookCrossRefContext?: BookCrossRefContext,
): PdfLinkAnnotationSpec[] =>
  linkRectsToAnnotations(collectCrossReferenceLinkRects(doc, docEngine, bookCrossRefContext));

const extractTocLinkAnnotations = (
  doc: DocumentData,
  docEngine: DocumentEngine,
): PdfLinkAnnotationSpec[] => linkRectsToAnnotations(collectTocEntryLinkRects(doc, docEngine));

const extractTocPdfOutlines = (
  doc: DocumentData,
  docEngine: DocumentEngine,
): PdfOutlineNodeSpec[] => {
  const instances = doc.tocInstances;
  if (!instances || instances.length === 0) return [];
  const outlines: PdfOutlineNodeSpec[] = [];

  for (const inst of instances) {
    const nodes = resolveTocOutlineNodes(doc, inst, docEngine);
    if (nodes.length === 0) continue;
    const stack: { level: number; node: PdfOutlineNodeSpec }[] = [];

    for (const entry of nodes) {
      const node: PdfOutlineNodeSpec = {
        title: entry.title,
        pageIndex: entry.pageIndex,
        ...(entry.documentId !== undefined && { documentId: entry.documentId }),
      };
      while (stack.length > 0) {
        const top = stack[stack.length - 1];
        if (top === undefined || top.level < entry.level) break;
        stack.pop();
      }
      const parentEntry = stack[stack.length - 1];
      if (parentEntry === undefined) {
        outlines.push(node);
      } else {
        const parent = parentEntry.node;
        if (!parent.children) parent.children = [];
        parent.children.push(node);
      }
      stack.push({ level: entry.level, node });
    }
  }
  return outlines;
};

/**
 * DocumentData의 각 페이지를 PageEngine으로 구축한 뒤 DocumentEngine에 편입
 * (`adoptPageEngines`)해 문서 레벨 배치를 수행하고, 페이지별 printPostData를
 * **스트리밍**으로 추출한다. Playwright 없이 Node.js 환경에서 직접 엔진을 구동한다.
 *
 * 파이프라인 (DocumentEngine + adoptPageEngines 기반):
 * 1. `normalizeDocumentData` — 레거시(children 루트)·신형(pages)을 모두 pages로
 *    정규화한다. 문서 레벨 `stories`(텍스트 스레딩 체인)는 그대로 보존된다.
 * 2. 페이지별 `PageEngine` 구축 — 프레임 트리 빌드 + 이미지 디코딩. **각 면의
 *    layout 완료 직후 해당 면의 base64 data URI를 폐기한다** (엔진이 이미
 *    RGBA로 디코드했으므로 이후로는 불필요).
 * 3. `DocumentEngine.adoptPageEngines` — 엔진을 복제하지 않고 참조만 편입한다
 *    (편집기 DOM 경로와 동일한 단일 소스 메커니즘).
 * 4. `DocumentEngine.layout()` — stories 체인의 크로스 페이지 텍스트 분배
 *    (`_ensureAutoThreads` + `_layoutThreads`). **체인 후보(명시 stories 또는
 *    group-article 자동 감지)가 없으면 no-op**이므로 무스레드 문서의 출력은
 *    전환 전과 동일하다. 스레드 체인에서 이어지는 프레임은 content 없이
 *    저장되므로, 이 분배를 거쳐야만 텍스트가 채워진다.
 * 5. `ensureCommitted()` 후 **면별 지연 열거 스트림**을 반환한다 — 소비자는 한
 *    면씩 받아 처리하고, 처리가 끝나면 해당 면의 엔진·printPostData가 해제된다.
 *    `DocumentEngine.printPostData`(평탄 배열)은 페이지 경계를 소실하므로
 *    사용하지 않고 편입된 페이지 엔진에서 면 단위로 추출한다.
 *
 * **메모리 상한(1단계)**: 소비 중 동시 생존 = 스레드 확정을 위한 전 면의
 * (base64 폐기로 가벼워진) 엔진 + 현재 면의 postData 1개분. 남은 피크는
 * 2단계 과제다 — 면별 엔진의 RGBA는 layout-element 해제 API가, pdf-lib 최종
 * 문서는 면별/청크 파일+병합이 필요하다.
 *
 * **소비 계약**: 입력 `documentData`의 소유권을 넘겨받아 소비한다 (이미지 url
 * 폐기·엔진 참조 해제). 호출부는 호출 후 원본을 재사용하지 않는다.
 *
 * 엔진의 printPostData는 모든 단위가 mm이며, 변환 없이 그대로 반환한다.
 * render-pdf.ts에서 mm → pt 변환을 수행한다.
 *
 * 읽기 계약: `printPostData`는 순수 읽기(dirty 시 `DirtyPendingError` throw)이므로
 * 커밋 경계(`PageEngine.layout()` → `DocumentEngine.layout()` → `ensureCommitted()`)를
 * 모두 거친 뒤 스트림에서 읽는다.
 *
 * @param options - {@link ExtractPostDataOptions}
 * @returns 페이지 순서를 보존한 `pages` 비동기 이터러블 (면당 widthMm/heightMm/postData)
 * @throws 폰트 로딩에 실패하면 로더 초기화 오류가, 커밋되지 않은(dirty) 엔진에서
 *         printPostData를 읽으면 `DirtyPendingError`가 그대로 전파된다.
 *
 * @example
 * ```ts
 * const { pages } = await extractPostData({
 *   documentData, // DocumentData — stories(스레딩 체인) 포함 가능
 *   fonts: [{ family: 'Myoungjo', base64Data }],
 *   colorSet: {},
 * });
 * for await (const page of pages) {
 *   // page = { widthMm, heightMm, postData } — 한 면씩 소비되며 이전 면은 해제된다.
 *   // 크로스 페이지 스토리는 문서 레벨에서 분배가 완료된 상태다.
 * }
 * ```
 */
export const extractPostData = async (options: ExtractPostDataOptions): Promise<ExtractPostDataResult> => {
  const { documentData, fonts, colorSet } = options;

  logger.log('Extracting printPostData via DocumentEngine (adopted PageEngines, streaming)...');

  const colorRegistry = ColorRegistryEngineImpl.create();
  colorRegistry.init(colorSet);

  const fontLoader = FontLoaderEngineImpl.create();
  const fontInputs: Font[] = fonts.map((f) => ({
    family: f.family,
    base64Data: f.base64Data,
  }));
  await fontLoader.init(fontInputs);

  const doc = normalizeDocumentData(documentData);

  // ① 페이지별 PageEngine 구축 — 면의 프레임 트리를 빌드하고 페이지 치수·경계의
  //    단일 소스가 된다. layout 완료 직후 해당 면의 base64 data URI를 폐기해
  //    문자열 체류를 면 1개분으로 묶는다.
  const builtPages: BuiltPage[] = [];
  for (const page of doc.pages ?? []) {
    const engine = PageEngine.create(page, fontLoader, colorRegistry, undefined);
    // ESM / tsx ESM 환경에서 필수 — layout() 전에 pngjs 사전 로드
    engine.childrenData = page.children ?? [];
    await engine.prepareImageDecoder();
    engine.layout();
    releaseInlinedImageUris(page);
    builtPages.push({ page, engine });
  }

  // ② 문서 엔진 편입 + 문서 레벨 배치 — 편집기(DOM 경로)와 동일한 메커니즘.
  //    adoptPageEngines는 엔진을 복제하지 않고 참조를 편입해 단일 소스를 유지하며,
  //    문서 레벨 기본 스타일(docDefaults)을 페이지에 주입한다.
  const docEngine = DocumentEngine.create(doc, fontLoader, colorRegistry, undefined);
  docEngine.adoptPageEngines(builtPages.map((built) => built.engine));
  // 인쇄 파이프라인은 걸침 프레임을 스니펫으로 렌더한다 — 플래그 ON.
  // descriptor가 없는 문서는 해석이 no-op이라 출력이 byte-identical하다.
  docEngine.crossPageSpan = true;
  if (options.bookContext !== undefined) {
    docEngine.setBookContext(options.bookContext);
  }
  // ③ stories 체인의 크로스 페이지 텍스트 분배 — 체인 후보가 없으면 no-op라
  //    기존(무스레드) 문서의 출력은 전환 전과 동일하다.
  docEngine.layout();
  // ③′ 마스터 슬롯의 인라인 이미지 data URI는 docEngine.layout()에서 모든 일반 페이지 투영이 끝난 뒤 일괄 해제한다.
  for (const master of doc.masters ?? []) {
    for (const slot of master.pages) {
      releaseInlinedImageUris(slot);
    }
  }
  // ④ 스레드 분배가 프레임 엔진에 남긴 pending 변경을 커밋한다 —
  //    printPostData는 dirty 상태에서 DirtyPendingError를 throw한다.
  docEngine.ensureCommitted();

  const linkAnnotations = [
    ...extractCrossRefLinkAnnotations(doc, docEngine, options.bookCrossRefContext),
    ...extractTocLinkAnnotations(doc, docEngine),
  ];
  const outlines = extractTocPdfOutlines(doc, docEngine);
  const bookFinalListStates = docEngine.getFinalNamedListStates();
  const finalNamedListStates: NamedListStateMap | undefined =
    bookFinalListStates.size > 0 ? bookFinalListStates : undefined;
  const incomingNoteSeeds = options.bookContext?.initialNoteSeeds;
  const hasNoteItems =
    (doc.footnotes?.length ?? 0) > 0 ||
    (doc.endnotes?.length ?? 0) > 0 ||
    doc.footnoteOptions !== undefined ||
    doc.endnoteOptions !== undefined;
  const finalNoteSeeds: NoteSeedMap | undefined =
    options.bookContext !== undefined && (hasNoteItems || incomingNoteSeeds !== undefined)
      ? docEngine.getFinalNoteSeeds()
      : undefined;

  // ④′ 걸침 프레임 인쇄 스니펫을 1회 추출한다(§12) — 소유 면 엔진이 스트리밍
  //    중 GC된 뒤에도 대상 면에서 그릴 수 있도록 아이템·배치를 미리 확정한다.
  const rawSnippets: CrossPagePrintSnippet[] = docEngine.crossPagePrintSnippets;

  // pages 모드: 관여 면마다 복사본(placement)을 배치한다.
  const snippetsByPage = new Map<number, PageCrossPageSnippet[]>();
  for (const snippet of rawSnippets) {
    for (const placement of snippet.placements) {
      const list = snippetsByPage.get(placement.pageNumber) ?? [];
      list.push({
        frameId: snippet.frameId,
        widthMm: snippet.widthMm,
        heightMm: snippet.heightMm,
        ...(snippet.rotationDeg !== undefined ? { rotationDeg: snippet.rotationDeg } : {}),
        zIndex: snippet.zIndex,
        deltaXMm: placement.deltaXMm,
        deltaYMm: placement.deltaYMm,
        items: snippet.items,
      });
      snippetsByPage.set(placement.pageNumber, list);
    }
  }

  // ⑤ 오버랩 계산이 문서 전체 기준으로 종료됐다(이후 어떤 배치도 없다) —
  //    소비 파이프라인 전용 계약 API로 전 면의 이미지 픽셀을 해제해,
  //    추출·렌더링 구간의 피크에서 픽셀을 제거한다 (기하 정보는 유지).
  for (const built of builtPages) {
    built.engine.releaseImagePixels();
  }

  // ⑥ 출력 모드에 따라 면별(pages) 또는 행별(spreads) 스트림을 반환한다.
  //    모드는 문서 필드(`DocumentData.outputMode`)가 단일 소스다 (T10) — 호출부 인자 없음.
  const mode = doc.outputMode ?? 'pages';
  logger.log('printPostData stream ready', { pageCount: builtPages.length, mode });
  if (mode === 'spreads') {
    const rowTable = buildRowTable(
      {
        width: doc.width,
        height: doc.height,
        ...(doc.spreadPages !== undefined && { spread: doc.spreadPages }),
        ...(doc.slotMode !== undefined && { slotMode: doc.slotMode }),
        paragraphStyle: doc.paragraphStyle ?? {},
        textStyle: doc.textStyle ?? {},
      },
      builtPages.map((built) => built.page),
    );
    // 스트림은 점유된 행을 오름차순으로 1행당 1레코드로 방출한다. 링크·아웃라인의
    // 인덱스는 그 방출 순서(0-based 로컬 행 인덱스)여야 한다 — 페이지 번호에서
    // 파생된 전역 행 번호(`entry.row`)는 번호 공백·전역 오프셋에서 레코드 인덱스와 다르다.
    const sortedRows = [...new Set([...rowTable.values()].map((entry) => entry.row))].sort(
      (a, b) => a - b,
    );
    const localRowIndex = new Map(sortedRows.map((row, index) => [row, index] as const));
    const pageToSpread = new Map<number, { rowIdx: number; originXMm: number }>();
    for (const entry of rowTable.values()) {
      pageToSpread.set(entry.pageIndex, {
        rowIdx: localRowIndex.get(entry.row) ?? 0,
        originXMm: entry.leftMm,
      });
    }
    const spreadLinks: PdfLinkAnnotationSpec[] = [];
    for (const l of linkAnnotations) {
      const src = pageToSpread.get(l.sourcePageIndex);
      if (!src) continue;
      if (l.targetDocumentId === undefined) {
        const dst = pageToSpread.get(l.targetPageIndex);
        if (!dst) continue;
        spreadLinks.push({
          sourcePageIndex: src.rowIdx,
          targetPageIndex: dst.rowIdx,
          rectMm: { ...l.rectMm, x: l.rectMm.x + src.originXMm },
        });
      } else {
        // 타 문서 대상은 로컬 페이지 인덱스를 유지한다 — 북 파이프라인이 대상 문서
        // 오프셋과 대상 문서의 페이지→글로벌 레코드 매핑으로 글로벌 인덱스를 계산한다.
        spreadLinks.push({
          sourcePageIndex: src.rowIdx,
          targetPageIndex: l.targetPageIndex,
          rectMm: { ...l.rectMm, x: l.rectMm.x + src.originXMm },
          targetDocumentId: l.targetDocumentId,
        });
      }
    }
    const currentDocId = options.bookContext?.documentId ?? doc.id;
    const mapOutlinesToSpread = (nodes: PdfOutlineNodeSpec[]): PdfOutlineNodeSpec[] =>
      nodes.map((n) => {
        // 타 문서를 가리키는 북 목차 항목의 pageIndex는 대상 문서의 로컬 페이지
        // 인덱스다 — 이 문서의 행 매핑으로 변환하면 안 된다.
        const sameDocument = n.documentId === undefined || n.documentId === currentDocId;
        return {
          ...n,
          pageIndex: sameDocument ? (pageToSpread.get(n.pageIndex)?.rowIdx ?? n.pageIndex) : n.pageIndex,
          ...(n.children !== undefined && { children: mapOutlinesToSpread(n.children) }),
        };
      });
    const spreadOutlines = mapOutlinesToSpread(outlines);
    const emittedSpreadCount = sortedRows.length;
    return {
      pages: createSpreadStream(builtPages, rawSnippets, rowTable),
      emittedPageCount: emittedSpreadCount,
      ...(finalNamedListStates !== undefined && { finalNamedListStates }),
      ...(finalNoteSeeds !== undefined && { finalNoteSeeds }),
      ...(spreadLinks.length > 0 && { linkAnnotations: spreadLinks }),
      ...(spreadOutlines.length > 0 && { outlines: spreadOutlines }),
    };
  }
  const pageNumbers = resolvePageEffectiveNumbers(
    builtPages.map((built) => ({
      id: built.page.id ?? '',
      ...(built.page.pageNumber !== undefined && { pageNumber: built.page.pageNumber }),
    })),
  );
  return {
    pages: createPageStream(builtPages, snippetsByPage, pageNumbers),
    emittedPageCount: builtPages.length,
    ...(finalNamedListStates !== undefined && { finalNamedListStates }),
    ...(finalNoteSeeds !== undefined && { finalNoteSeeds }),
    ...(linkAnnotations.length > 0 && { linkAnnotations }),
    ...(outlines.length > 0 && { outlines }),
  };
};