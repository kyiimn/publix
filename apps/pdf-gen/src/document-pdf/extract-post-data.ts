import { createLogger } from '@publix/core';
import {
  PageEngine,
  DocumentEngine,
  FontLoaderEngineImpl,
  ColorRegistryEngineImpl,
  normalizeDocumentData,
  resolvePageEffectiveNumbers,
  type DocumentData,
  type PageData,
  type PrintPostData,
  type CMYKColorSet,
  type Font,
} from 'layout-element/engine';
import type { FontEntry } from './types.js';
import { collectPageImageNodes } from './inline-images.js';

const logger = createLogger('ExtractPostData');

const DATA_URI_PREFIX = 'data:';

export type ExtractPostDataOptions = {
  documentData: DocumentData;
  fonts: FontEntry[];
  colorSet: CMYKColorSet;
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

/** 단일 페이지의 인쇄 데이터 (페이지 치수 + 요소별 렌더링 정보). */
export type PagePostData = {
  widthMm: number;
  heightMm: number;
  postData: PrintPostData[];
  /** 이 면에 그릴 걸침 프레임 스니펫 (없으면 생략 — 비걸침 문서 byte-identical) */
  crossPageSnippets?: PageCrossPageSnippet[];
};

export type ExtractPostDataResult = {
  pages: AsyncIterable<PagePostData>;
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
        postData: built.engine.printPostData,
        ...(snippets && snippets.length > 0 ? { crossPageSnippets: snippets } : {}),
      };
      built = undefined;
      yield pagePost;
    }
  })();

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
  // ③ stories 체인의 크로스 페이지 텍스트 분배 — 체인 후보가 없으면 no-op라
  //    기존(무스레드) 문서의 출력은 전환 전과 동일하다.
  docEngine.layout();
  // ④ 스레드 분배가 프레임 엔진에 남긴 pending 변경을 커밋한다 —
  //    printPostData는 dirty 상태에서 DirtyPendingError를 throw한다.
  docEngine.ensureCommitted();

  // ④′ 걸침 프레임 인쇄 스니펫을 1회 추출한다(§12) — 소유 면 엔진이 스트리밍
  //    중 GC된 뒤에도 대상 면에서 그릴 수 있도록 아이템·배치를 미리 확정한다.
  const snippetsByPage = new Map<number, PageCrossPageSnippet[]>();
  const snippetSource = docEngine as unknown as {
    crossPagePrintSnippets?: Array<{
      frameId: string;
      widthMm: number;
      heightMm: number;
      rotationDeg?: number;
      zIndex: number;
      items: PrintPostData[];
      placements: Array<{ pageNumber: number; deltaXMm: number; deltaYMm: number }>;
    }>;
  };
  for (const snippet of snippetSource.crossPagePrintSnippets ?? []) {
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

  // ⑥ 면별 지연 열거 반환 — 이 시점에 doc/docEngine 스코프 참조는 종료되고,
  //    스트림은 builtPages만 캡처한다. 소비가 진행되며 면 엔진이 순차 해제된다.
  logger.log('printPostData stream ready', { pageCount: builtPages.length });
  const pageNumbers = resolvePageEffectiveNumbers(
    builtPages.map((built) => ({
      id: built.page.id ?? '',
      ...(built.page.pageNumber !== undefined && { pageNumber: built.page.pageNumber }),
    })),
  );
  return { pages: createPageStream(builtPages, snippetsByPage, pageNumbers) };
};