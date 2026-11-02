import { createLogger } from '@publix/core';
import {
  PageEngine,
  FontLoaderEngineImpl,
  ColorRegistryEngineImpl,
  normalizeDocumentData,
  type DocumentData,
  type PrintPostData,
  type CMYKColorSet,
  type Font,
} from 'layout-element/engine';
import type { FontEntry } from './types.js';

const logger = createLogger('ExtractPostData');

export type ExtractPostDataOptions = {
  documentData: DocumentData;
  fonts: FontEntry[];
  colorSet: CMYKColorSet;
};

/** 단일 페이지의 인쇄 데이터 (페이지 치수 + 요소별 렌더링 정보). */
export type PagePostData = {
  widthMm: number;
  heightMm: number;
  postData: PrintPostData[];
};

export type ExtractPostDataResult = {
  pages: PagePostData[];
};

/**
 * DocumentData의 각 페이지를 PageEngine으로 배치해 페이지별 printPostData를 추출한다.
 * Playwright 없이 Node.js 환경에서 직접 엔진을 구동한다.
 *
 * 엔진의 printPostData는 모든 단위가 mm이며, 변환 없이 그대로 반환한다.
 * render-pdf.ts에서 mm → pt 변환을 수행한다. 레거시 단일 PageData(children 루트)는
 * `normalizeDocumentData`가 단일 페이지 DocumentData로 정규화한다.
 *
 * 읽기 계약: `printPostData`는 순수 읽기(dirty 시 `DirtyPendingError` throw)이므로
 * `engine.layout()`을 커밋 경계로 먼저 수행한 뒤 읽는다.
 *
 * @param options - {@link ExtractPostDataOptions}
 * @returns 페이지 순서를 보존한 `pages` 배열 (페이지당 widthMm/heightMm/postData)
 */
export const extractPostData = async (options: ExtractPostDataOptions): Promise<ExtractPostDataResult> => {
  const { documentData, fonts, colorSet } = options;

  logger.log('Extracting printPostData via PageEngine (per page)...');

  const colorRegistry = ColorRegistryEngineImpl.create();
  colorRegistry.init(colorSet);

  const fontLoader = FontLoaderEngineImpl.create();
  const fontInputs: Font[] = fonts.map((f) => ({
    family: f.family,
    base64Data: f.base64Data,
  }));
  await fontLoader.init(fontInputs);

  const pages = normalizeDocumentData(documentData).pages ?? [];
  const result: PagePostData[] = [];

  for (const page of pages) {
    const engine = PageEngine.create(page, fontLoader, colorRegistry, undefined);
    // ESM / tsx ESM 환경에서 필수 — layout() 전에 pngjs 사전 로드
    engine.childrenData = page.children ?? [];
    await engine.prepareImageDecoder();
    engine.layout();

    const postData = engine.printPostData;
    result.push({ widthMm: page.width, heightMm: page.height, postData });
  }

  logger.log('printPostData extracted', { pageCount: result.length, items: result.reduce((n, p) => n + p.postData.length, 0) });

  return { pages: result };
};
