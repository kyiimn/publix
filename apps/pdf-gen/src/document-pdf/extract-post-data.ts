import { createLogger } from '@paper-gen/core';
import {
  DocumentEngine,
  FontLoaderEngineImpl,
  ColorRegistryEngineImpl,
  type DocumentData,
  type PrintPostData,
  type CMYKColorSet,
  type Font,
} from 'layout-element/engine';
import type { FontEntry } from './types.js';

const logger = createLogger('ExtractPostData');

export type { FontEntry };

export type ExtractPostDataOptions = {
  documentData: DocumentData;
  fonts: FontEntry[];
  colorSet: CMYKColorSet;
};

export type ExtractPostDataResult = {
  postData: PrintPostData[];
};

/**
 * DocumentEngine을 사용하여 layout-element 엔진에서 printPostData를 추출한다.
 * Playwright 없이 Node.js 환경에서 직접 엔진을 구동한다.
 *
 * 엔진의 printPostData는 모든 단위가 mm이며, 변환 없이 그대로 반환한다.
 * render-pdf.ts에서 mm → pt 변환을 수행한다.
 *
 * 읽기 계약: `printPostData`/`extractData`는 순수 읽기(dirty 시 `DirtyPendingError`
 * throw, 자가 치유 없음)이므로 `engine.layout()`을 커밋 경계로 먼저 수행한 뒤 읽는다.
 *
 * @param options - {@link ExtractPostDataOptions}
 * @returns `postData` (요소별 렌더링 정보, mm 단위)
 */
export const extractPostData = async (options: ExtractPostDataOptions): Promise<ExtractPostDataResult> => {
  const { documentData, fonts, colorSet } = options;

  logger.log('Extracting printPostData via DocumentEngine...');

  const colorRegistry = ColorRegistryEngineImpl.create();
  colorRegistry.init(colorSet);

  const fontLoader = FontLoaderEngineImpl.create();
  const fontInputs: Font[] = fonts.map((f) => ({
    family: f.family,
    base64Data: f.base64Data,
  }));
  await fontLoader.init(fontInputs);

  const engine = DocumentEngine.create(documentData, fontLoader, colorRegistry, undefined);
  // ESM / tsx ESM 환경에서 필수 — layout() 전에 pngjs 사전 로드
  engine.childrenData = documentData.children ?? [];
  await engine.prepareImageDecoder();
  engine.layout();

  const postData = engine.printPostData;
  logger.log('printPostData extracted', { items: postData.length });

  return { postData };
};