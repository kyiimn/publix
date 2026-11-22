import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  PageEngine,
  FontLoaderEngineImpl,
  ColorRegistryEngineImpl,
  normalizeDocumentData,
  resolveEffectiveBleed,
  type DocumentData,
  type FrameData,
  type ImageData,
  type ImageEngine,
  type PrintPostData,
  type TextFrameData,
} from 'layout-element/engine';
import { extractPostData } from './extract-post-data.js';
import type { ExtractPostDataOptions, ExtractPostDataResult, PagePostData } from './extract-post-data.js';
import { collectPageImageNodes } from './inline-images.js';
import type { FontEntry } from './types.js';

// ─── 픽스처 상수 ─────────────────────────────────────────────────────────────
// 지오메트리는 layout-element 검증 스크립트(scripts/verify-threading.mjs,
// verify-chain-split.mjs)와 동일 수치를 사용한다 — 해당 구성에서 재현 가능한
// 오버플로우(head overflow → 다음 프레임 feed-forward)가 실증돼 있다.

/** 검증 폰트 파일 경로 (layout-element 예제 명조 TTF — 스레딩 검증과 동일 폰트). */
const FONT_TTF_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../packages/layout-element/examples/fonts/KMIBMyoungjo.ttf',
);

const FONT_FAMILY = 'Myoungjo';
const PAGE_WIDTH_MM = 257;
const PAGE_HEIGHT_MM = 370;
const PAGE_COLUMNS = 6;
const PAGE_GAP = 3;
const FRAME_LEFT_MM = 10;
const FRAME_TOP_MM = 10;
const FRAME_WIDTH_MM = 237;
const FRAME_HEIGHT_MM = 6;
const HEAD_FRAME_ID = 'frame-head';
const HEAD_PARA_ID = 'para-head';
const CONT_FRAME_ID = 'frame-cont';
const CONT_PARA_ID = 'para-cont';
const GROUP_ARTICLE_FRAME_HEIGHT_MM = 12;
const SECOND_GROUP_TOP_MM = 30;
const AUTO_HEAD_FRAME_ID = 'ga-1';
const AUTO_CONT_FRAME_ID = 'ga-1-b2';
const AUTO_HEAD_PARA_ID = 'auto-para-head';
const AUTO_CONT_PARA_ID = 'auto-para-cont';
const AUTO_ARTICLE_UID = 'article-1';
const BODY_COLUMN_COUNT = 2;
const IMAGE_FRAME_ID = 'img-frame';
const IMAGE_NODE_ID = 'img-1';
const IMAGE_FRAME_WIDTH_MM = 100;
const IMAGE_FRAME_HEIGHT_MM = 50;
const IMAGE_DPI = 300;

/**
 * 1×1 RGBA PNG data URI (pngjs 디코드 사전 검증 완료) — base64 폐기 계약
 * 검증용 픽스처.
 */
const ONE_PIXEL_PNG_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/**
 * 스토리 텍스트 — 공백·탭·개행 없는 순수 한글 반복문.
 * printPostData의 라인 경계 공백 strip 규칙이 적용될 것이 없으므로
 * 인쇄된 글자 스트림을 story와 직접 비교할 수 있다 (오탐 방지).
 */
const STORY_TEXT = '가나다라마바사아자차카타파하'.repeat(40);

const PAGE_PARAGRAPH_STYLE = { lineGap: 1.2 };
const PAGE_TEXT_STYLE = { fontSize: 4, fontFamily: FONT_FAMILY };

/** 검증 폰트 엔트리 — 모듈 로드 시 1회만 읽는다. */
const FONT_ENTRY: FontEntry = {
  family: FONT_FAMILY,
  base64Data: readFileSync(FONT_TTF_PATH).toString('base64'),
};

/**
 * absolute 프레임 1개 + 그 안의 텍스트 프레임 1개로 구성된 면의 자식 FrameData를
 * 만든다.
 *
 * `content`를 생략하면(= 이어지는 프레임) 저장 데이터에 텍스트가 없으며,
 * 스레드 분배가 문서 레벨(layout)에서 수행될 때만 채워진다.
 *
 * @param frameId - 래퍼 프레임 id
 * @param paraId - 텍스트 프레임(문단) id — 스토리 체인(textFrameIds)이 참조하는 id
 * @param content - 문단 content. head는 스토리 전체, 이어지는 프레임은 undefined
 * @param columnCount - 텍스트 프레임 컬럼 수
 * @returns 면 children 배열의 첫 요소로 쓰일 FrameData
 */
const buildTextFrameChild = (
  frameId: string,
  paraId: string,
  content: string | undefined,
  columnCount: number,
): FrameData => ({
  type: 'frame',
  id: frameId,
  position: 'absolute',
  left: FRAME_LEFT_MM,
  top: FRAME_TOP_MM,
  width: FRAME_WIDTH_MM,
  height: FRAME_HEIGHT_MM,
  zIndex: 1,
  children: {
    id: paraId,
    type: 'text-frame',
    ...(content !== undefined && { content }),
    column: columnCount,
    gap: 3,
    paragraphStyle: {},
    textStyle: {},
  },
});

/**
 * group-article 래퍼 프레임 + body 프레임(텍스트 프레임 포함) 구조의
 * 면 children 요소를 만든다 (verify-chain-split.mjs twoFrameArticle와
 * 동일 구조). 같은 `contentUid`를 공유하는 body들이 자동 체인 후보가 된다.
 *
 * @param frameId - group-article 래퍼 프레임 id
 * @param paraId - body 안 텍스트 프레임(문단) id
 * @param contentUid - 기사 UID — 자동 체인 그룹핑 키
 * @param content - 문단 content. undefined면 빈 body(체인 이어짐 후보)
 * @param frameTop - 래퍼 프레임 top(mm) — 두 body가 서로 겹치지 않게 배치
 * @returns 면 children 배열의 요소 FrameData
 */
const buildGroupArticleChild = (
  frameId: string,
  paraId: string,
  contentUid: string,
  content: string | undefined,
  frameTop: number,
): FrameData => ({
  type: 'frame',
  id: frameId,
  role: 'group-article',
  position: 'absolute',
  left: FRAME_LEFT_MM,
  top: frameTop,
  width: FRAME_WIDTH_MM,
  height: GROUP_ARTICLE_FRAME_HEIGHT_MM,
  zIndex: 1,
  children: [{
    type: 'frame',
    id: `${frameId}-body`,
    role: 'body',
    position: 'absolute',
    left: 0,
    top: 0,
    width: FRAME_WIDTH_MM,
    height: FRAME_HEIGHT_MM,
    contentUid,
    children: {
      id: paraId,
      type: 'text-frame',
      ...(content !== undefined && { content }),
      column: BODY_COLUMN_COUNT,
      gap: 3,
      paragraphStyle: {},
      textStyle: {},
    },
  }],
});

/**
 * 2면 문서를 만든다. 면1 = head 프레임(STORY_TEXT 보유), 면2 = 이어지는
 * 프레임(content 없음). `stories`를 주면 head → 이어지는 프레임의
 * 크로스 페이지 체인이 형성된다.
 *
 * @param stories - 문서 레벨 stories. undefined면 비-스레드 문서가 된다
 * @returns 2면 DocumentData
 */
const buildTwoPageDocument = (stories: DocumentData['stories']): DocumentData => ({
  width: PAGE_WIDTH_MM,
  height: PAGE_HEIGHT_MM,
  columns: PAGE_COLUMNS,
  gap: PAGE_GAP,
  paragraphStyle: PAGE_PARAGRAPH_STYLE,
  textStyle: PAGE_TEXT_STYLE,
  pages: [
    {
      width: PAGE_WIDTH_MM,
      height: PAGE_HEIGHT_MM,
      columns: PAGE_COLUMNS,
      gap: PAGE_GAP,
      paragraphStyle: PAGE_PARAGRAPH_STYLE,
      textStyle: PAGE_TEXT_STYLE,
      children: [buildTextFrameChild(HEAD_FRAME_ID, HEAD_PARA_ID, STORY_TEXT, 1)],
    },
    {
      width: PAGE_WIDTH_MM,
      height: PAGE_HEIGHT_MM,
      columns: PAGE_COLUMNS,
      gap: PAGE_GAP,
      paragraphStyle: PAGE_PARAGRAPH_STYLE,
      textStyle: PAGE_TEXT_STYLE,
      children: [buildTextFrameChild(CONT_FRAME_ID, CONT_PARA_ID, undefined, 1)],
    },
  ],
  ...(stories !== undefined && { stories }),
});

/**
 * 레거시 단일 면 문서(children 루트)를 만든다 — 구 저장 형식 회귀용.
 *
 * @returns 레거시 DocumentData
 */
const buildLegacySinglePageDocument = (): DocumentData => ({
  width: PAGE_WIDTH_MM,
  height: PAGE_HEIGHT_MM,
  columns: PAGE_COLUMNS,
  gap: PAGE_GAP,
  paragraphStyle: PAGE_PARAGRAPH_STYLE,
  textStyle: PAGE_TEXT_STYLE,
  children: [buildTextFrameChild(HEAD_FRAME_ID, HEAD_PARA_ID, STORY_TEXT, 1)],
});

/**
 * 자동 체인 대상 문서 — 단일 면에 같은 기사 UID(contentUid)를 공유하는
 * group-article body 2개. 명시 stories 없이 `_ensureAutoThreads`가
 * [head, cont] 체인을 형성해야 분배가 일어난다 (감사 §6.7.5 옵션 B).
 *
 * @returns 단일 면 DocumentData (stories 필드 없음)
 */
const buildAutoChainDocument = (): DocumentData => ({
  width: PAGE_WIDTH_MM,
  height: PAGE_HEIGHT_MM,
  columns: PAGE_COLUMNS,
  gap: PAGE_GAP,
  paragraphStyle: PAGE_PARAGRAPH_STYLE,
  textStyle: PAGE_TEXT_STYLE,
  pages: [{
    width: PAGE_WIDTH_MM,
    height: PAGE_HEIGHT_MM,
    columns: PAGE_COLUMNS,
    gap: PAGE_GAP,
    paragraphStyle: PAGE_PARAGRAPH_STYLE,
    textStyle: PAGE_TEXT_STYLE,
    children: [
      buildGroupArticleChild(AUTO_HEAD_FRAME_ID, AUTO_HEAD_PARA_ID, AUTO_ARTICLE_UID, STORY_TEXT, FRAME_TOP_MM),
      buildGroupArticleChild(AUTO_CONT_FRAME_ID, AUTO_CONT_PARA_ID, AUTO_ARTICLE_UID, undefined, SECOND_GROUP_TOP_MM),
    ],
  }],
});

/**
 * 자동 체인 후보가 형성되지 않는 문서 — group-article 1개에 body 1개.
 * `_ensureAutoThreads`가 감지 스캔을 수행하되 체인 후보(≥2 body)가 없어
 * 분배가 일어나지 않아야 한다 (보호 게이트 — byte-parity 대조군).
 *
 * @returns 단일 면 DocumentData (stories 필드 없음)
 */
const buildSingleBodyGroupArticleDocument = (): DocumentData => ({
  width: PAGE_WIDTH_MM,
  height: PAGE_HEIGHT_MM,
  columns: PAGE_COLUMNS,
  gap: PAGE_GAP,
  paragraphStyle: PAGE_PARAGRAPH_STYLE,
  textStyle: PAGE_TEXT_STYLE,
  pages: [{
    width: PAGE_WIDTH_MM,
    height: PAGE_HEIGHT_MM,
    columns: PAGE_COLUMNS,
    gap: PAGE_GAP,
    paragraphStyle: PAGE_PARAGRAPH_STYLE,
    textStyle: PAGE_TEXT_STYLE,
    children: [
      buildGroupArticleChild(AUTO_HEAD_FRAME_ID, AUTO_HEAD_PARA_ID, AUTO_ARTICLE_UID, STORY_TEXT, FRAME_TOP_MM),
    ],
  }],
});

/**
 * 이미지 프레임 1개(1×1 PNG data URI, objectFit none)를 둔 단일 면 문서 —
 * base64 폐기 계약과 인쇄 데이터 무영향 검증용.
 *
 * @returns 단일 면 DocumentData (이미지 1개)
 */
const buildSingleImagePageDocument = (): DocumentData => ({
  width: PAGE_WIDTH_MM,
  height: PAGE_HEIGHT_MM,
  columns: PAGE_COLUMNS,
  gap: PAGE_GAP,
  paragraphStyle: PAGE_PARAGRAPH_STYLE,
  textStyle: PAGE_TEXT_STYLE,
  pages: [{
    width: PAGE_WIDTH_MM,
    height: PAGE_HEIGHT_MM,
    columns: PAGE_COLUMNS,
    gap: PAGE_GAP,
    paragraphStyle: PAGE_PARAGRAPH_STYLE,
    textStyle: PAGE_TEXT_STYLE,
    children: [{
      type: 'frame',
      id: IMAGE_FRAME_ID,
      position: 'absolute',
      left: FRAME_LEFT_MM,
      top: FRAME_TOP_MM,
      width: IMAGE_FRAME_WIDTH_MM,
      height: IMAGE_FRAME_HEIGHT_MM,
      zIndex: 1,
      children: {
        id: IMAGE_NODE_ID,
        type: 'image',
        url: ONE_PIXEL_PNG_DATA_URI,
        dpi: IMAGE_DPI,
        x: 0,
        y: 0,
        width: IMAGE_FRAME_WIDTH_MM,
        height: IMAGE_FRAME_HEIGHT_MM,
        objectFit: 'none',
      },
    }],
  }],
});

/**
 * head → 이어지는 프레임의 크로스 페이지 스토리 체인 정의를 만든다.
 * 호출 시마다 새 배열을 반환해 테스트 간 데이터 공유·변이를 방지한다.
 *
 * @returns stories 배열 (DocumentData.stories)
 */
const buildCrossPageStories = (): DocumentData['stories'] => [
  { id: 'story-cross-page', textFrameIds: [HEAD_PARA_ID, CONT_PARA_ID] },
];

/**
 * 한 면의 printPostData에서 텍스트 프레임 글자를 문서 순서대로 이은 문자열을
 * 반환한다.
 *
 * @param page - 면별 인쇄 데이터
 * @returns 인쇄에 실제 반영된 텍스트 글자 스트림 (라인/컬럼 순서 보존)
 */
const printedTextOf = (page: PagePostData): string =>
  page.postData
    .filter((item) => item.data.type === 'text-frame')
    .flatMap((item) => (item as PrintPostData<TextFrameData>).chars ?? [])
    .map((c) => c.char)
    .join('');

/**
 * 전환 이전(레거시) 파이프라인 — DocumentEngine 편입 없이 페이지별
 * PageEngine만으로 printPostData를 추출한다 (전환 전 git HEAD 구현과 동일).
 *
 * 비-스레드 문서에서 {@link extractPostData}와 byte-identical임을 잠그는
 * 대조군이며, 스레드 문서에서는 문서 레벨 분배가 없어 이어지는 프레임이
 * 빈 채로 인쇄된다 (전환 동기가 된 결함의 재현).
 *
 * @param options - {@link ExtractPostDataOptions}
 * @returns 페이지 순서를 보존한 pages 배열 (구 구현과 동일 형식)
 * @throws 폰트 로딩 실패 또는 dirty 엔진 읽기 시 `DirtyPendingError`가 전파된다
 */
const extractPostDataLegacyPipeline = async (
  options: ExtractPostDataOptions,
): Promise<{ pages: PagePostData[] }> => {
  const { documentData, fonts, colorSet } = options;
  const colorRegistry = ColorRegistryEngineImpl.create();
  colorRegistry.init(colorSet);
  const fontLoader = FontLoaderEngineImpl.create();
  await fontLoader.init(fonts.map((f) => ({ family: f.family, base64Data: f.base64Data })));

  const pages = normalizeDocumentData(documentData).pages ?? [];
  const result: PagePostData[] = [];
  for (const page of pages) {
    const engine = PageEngine.create(page, fontLoader, colorRegistry, undefined);
    engine.childrenData = page.children ?? [];
    await engine.prepareImageDecoder();
    engine.layout();
    result.push({ widthMm: page.width, heightMm: page.height, bleedMm: resolveEffectiveBleed(page), postData: engine.printPostData });
  }
  return { pages: result };
};

/**
 * extractPostData의 페이지 스트림을 배열로 수집한다 (페이지 순서 보존).
 * 스트리밍 API를 소비하는 단언들이 기존 배열 기대값을 그대로 쓰게 한다.
 *
 * @param run - 아직 소비 전의 extractPostData 호출
 * @returns 수집된 PagePostData 배열 (페이지 순서)
 * @throws 스트림 소비 중 오류가 그대로 전파된다
 */
const collectPages = async (run: Promise<ExtractPostDataResult>): Promise<PagePostData[]> => {
  const { pages } = await run;
  const collected: PagePostData[] = [];
  for await (const page of pages) {
    if (!('kind' in page)) collected.push(page);
  }
  return collected;
};

describe('extractPostData — DocumentEngine + adoptPageEngines 기반', () => {
  it('크로스 페이지 스토리 체인: head의 overflow 텍스트가 다음 면으로 흐른다', async () => {
    const doc = buildTwoPageDocument(buildCrossPageStories());

    const pages = await collectPages(extractPostData({
      documentData: doc,
      fonts: [FONT_ENTRY],
      colorSet: {},
    }));

    expect(pages).toHaveLength(2);
    const [page1Text = '', page2Text = ''] = pages.map(printedTextOf);

    // head 프레임이 배치되고, 스토리가 프레임을 넘치며,
    // 이어지는 프레임(면2)에 텍스트가 흘러 들어갔는지 — 전환 전이라면
    // 고립 PageEngine은 분배를 수행하지 않아 면2가 빈 채로 인쇄된다.
    expect(page1Text.length).toBeGreaterThan(0);
    expect(page2Text.length).toBeGreaterThan(0);

    // seam 무결성 — 면1 스트림은 story[0..n1], 면2 스트림은 story[n1..n1+n2].
    // (무중복·무누락·순서 보존의 feed-forward 증명)
    expect(STORY_TEXT.startsWith(page1Text)).toBe(true);
    expect(STORY_TEXT.slice(page1Text.length).startsWith(page2Text)).toBe(true);
  });

  it('stories 없는 문서: 이어지는 프레임은 빈 채로 인쇄된다 (기존 동작 회귀)', async () => {
    const doc = buildTwoPageDocument(undefined);

    const pages = await collectPages(extractPostData({
      documentData: doc,
      fonts: [FONT_ENTRY],
      colorSet: {},
    }));

    expect(pages).toHaveLength(2);
    const [page1Text = '', page2Text = ''] = pages.map(printedTextOf);

    // 면1은 자기 content를 그대로 배치하고, content 없는 면2 프레임은
    // 분배가 없으므로 비어 있어야 한다 — 비-스레드 문서의 기존 동작.
    expect(page1Text.length).toBeGreaterThan(0);
    expect(page2Text).toBe('');
  });

  it('자동 체인(group-article 감지): 명시 stories 없이도 기사별 분배가 인쇄에 반영된다', async () => {
    const pages = await collectPages(extractPostData({
      documentData: buildAutoChainDocument(),
      fonts: [FONT_ENTRY],
      colorSet: {},
    }));

    expect(pages).toHaveLength(1);
    const [first] = pages;
    expect(first).toBeDefined();

    const textItems = (first?.postData ?? []).filter((item) => item.data.type === 'text-frame');
    expect(textItems).toHaveLength(2);

    const charsByParaId = new Map(
      textItems.map((item) => [
        item.data.id,
        (item as PrintPostData<TextFrameData>).chars?.map((c) => c.char).join('') ?? '',
      ]),
    );
    const headChars = charsByParaId.get(AUTO_HEAD_PARA_ID) ?? '';
    const contChars = charsByParaId.get(AUTO_CONT_PARA_ID) ?? '';

    // 자동 체인이 형성되어 head의 overflow가 이어지는 body로 흘러야 한다 —
    // 같은 면 안 체인도 문서 레벨 분배가 필요하다는 점의 E2E 증명.
    expect(headChars.length).toBeGreaterThan(0);
    expect(contChars.length).toBeGreaterThan(0);

    // seam 무결성 — 같은 면 안 체인의 순서·무중복·무누락
    expect(STORY_TEXT.startsWith(headChars)).toBe(true);
    expect(STORY_TEXT.slice(headChars.length).startsWith(contChars)).toBe(true);
  });

  it('이미지 base64 data URI는 해당 면 layout 후 폐기되고, 인쇄 데이터는 url 필드 외 동일하다', async () => {
    const doc = buildSingleImagePageDocument();

    const pages = await collectPages(extractPostData({
      documentData: doc,
      fonts: [FONT_ENTRY],
      colorSet: {},
    }));

    expect(pages).toHaveLength(1);

    // 소비 계약 — 해당 면의 layout 완료 후 base64 문자열이 폐기되었다 (data: → '')
    const [firstPage] = doc.pages ?? [];
    const imageNode = firstPage !== undefined ? collectPageImageNodes(firstPage)[0] : undefined;
    expect(imageNode?.url).toBe('');

    // 레거시 파이프라인(폐기 없음)과의 대조 — url은 renderPdf가 소비하지 않는
    // 죽은 페이로드다(원본 식별은 data.id + realImages 맵 — press-pdf-generation.md §9.4),
    // 나머지 데이터는 폐기와 무관하게 동일해야 한다.
    const legacy = await extractPostDataLegacyPipeline({
      documentData: buildSingleImagePageDocument(),
      fonts: [FONT_ENTRY],
      colorSet: {},
    });
    const currentImageItems = (pages[0]?.postData ?? []).filter((item) => item.data.type === 'image');
    const legacyImageItems = (legacy.pages[0]?.postData ?? []).filter((item) => item.data.type === 'image');
    expect(currentImageItems).toHaveLength(1);
    expect(legacyImageItems).toHaveLength(1);

    // url은 두 파이프라인에서 값이 다르다(레거시: data URI / 현재: 폐기 '') —
    // 죽은 페이로드므로 양쪽을 정규화하고 나머지 필드를 비교한다.
    const currentData = { ...(currentImageItems[0] as PrintPostData<ImageData>).data, url: '' };
    const legacyData = { ...(legacyImageItems[0] as PrintPostData<ImageData>).data, url: '' };
    expect(currentData).toEqual(legacyData);
    expect((currentImageItems[0] as PrintPostData<ImageData>).rect.width).toBeGreaterThan(0);
  });

  it('비-스레드 문서는 전환 이전 파이프라인과 byte-identical하다 (출력 불변)', async () => {
    const fixtures: readonly DocumentData[] = [
      buildTwoPageDocument(undefined),          // 신형 2면 — stories·group-article 후보 없음
      buildSingleBodyGroupArticleDocument(),    // 자동 체인 감지 스캔은 실행되나 후보 없음 (보호 게이트)
      buildLegacySinglePageDocument(),          // 레거시(children 루트) 1면
    ];

    for (const doc of fixtures) {
      const legacy = await extractPostDataLegacyPipeline({ documentData: doc, fonts: [FONT_ENTRY], colorSet: {} });
      const current = await collectPages(extractPostData({ documentData: doc, fonts: [FONT_ENTRY], colorSet: {} }));
      expect(JSON.stringify(current)).toBe(JSON.stringify(legacy.pages));
    }
  });

  it('검출력 증명: 레거시 파이프라인은 스레드 문서의 면2를 비워 둔다 (전환 전 결함 재현)', async () => {
    const legacy = await extractPostDataLegacyPipeline({
      documentData: buildTwoPageDocument(buildCrossPageStories()),
      fonts: [FONT_ENTRY],
      colorSet: {},
    });

    const [, page2Text = ''] = legacy.pages.map(printedTextOf);

    // 구 파이프라인은 문서 레벨 분배가 없어 이어지는 프레임이 빈 채로
    // 인쇄된다 — 첫 테스트의 page2Text > 0 단언이 바로 이 결함을 검출한다는
    // 증명 (어설션 검출력 실증).
    expect(page2Text).toBe('');
  });

  it('레거시 단일 면(children 루트) 문서가 1면으로 정규화 인쇄된다 (회귀)', async () => {
    const pages = await collectPages(extractPostData({
      documentData: buildLegacySinglePageDocument(),
      fonts: [FONT_ENTRY],
      colorSet: {},
    }));

    expect(pages).toHaveLength(1);
    const [first] = pages;
    expect(first?.widthMm).toBe(PAGE_WIDTH_MM);
    expect(first?.heightMm).toBe(PAGE_HEIGHT_MM);
    expect(first !== undefined ? printedTextOf(first).length : 0).toBeGreaterThan(0);
  });

  it('releaseImagePixels: 최종 배치 후 픽셀 해제는 인쇄 출력을 바꾸지 않는다 (rgbaData 해제 계약)', async () => {
    const colorRegistry = ColorRegistryEngineImpl.create();
    colorRegistry.init({});
    const fontLoader = FontLoaderEngineImpl.create();
    await fontLoader.init([{ family: FONT_FAMILY, base64Data: FONT_ENTRY.base64Data }]);

    const [firstPage] = buildSingleImagePageDocument().pages ?? [];
    if (firstPage === undefined) {
      throw new Error('image fixture page missing');
    }
    const engine = PageEngine.create(firstPage, fontLoader, colorRegistry, undefined);
    engine.childrenData = firstPage.children ?? [];
    await engine.prepareImageDecoder();
    engine.layout();

    // Node 자동 디코드 — layout 시점에 픽셀이 주입됐다
    const imageEngine = engine.findEngineById(IMAGE_NODE_ID);
    expect(imageEngine).toBeDefined();
    expect((imageEngine as ImageEngine).rgbaData).not.toBeNull();

    const postBeforeRelease = JSON.stringify(engine.printPostData);

    // 소비 계약 — 최종 배치 확정 후 호출해 픽셀을 해제한다
    engine.releaseImagePixels();
    expect((imageEngine as ImageEngine).rgbaData).toBeNull();

    // 기하·인쇄 무영향 — printPostData는 픽셀을 읽지 않는다
    expect(JSON.stringify(engine.printPostData)).toBe(postBeforeRelease);
  });
});