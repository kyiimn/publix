/**
 * 북 spreads 출력의 전역 행 조립 순수 함수.
 *
 * 북 전역 유효 번호를 페이지에 주입한 뒤, 문서 경계·자동 빈 페이지를 넘어
 * 같은 전역 스프레드 행에 속하는 레코드를 병합한다. 슬롯 좌표는
 * `pageSpreadRowOf`(layout-element engine)가 단일 소스이며, 이 모듈은
 * `spreadPages >= 1` 임의 값에서 동작한다(2-up 전제 없음).
 *
 * @file packages/pdf-renderer/src/book-pdf/spread-row-plan.ts
 */

import { resolveEffectiveBleed, type DocumentData } from 'layout-element/engine';
import type { BleedMm, ExtractedSpreadRecord } from '../document-pdf/extract-post-data.js';

export const DEFAULT_BLEED: BleedMm = { left: 0, top: 0, right: 0, bottom: 0 };

/**
 * 북 spreads 병합 커서의 단일 상태.
 *
 * `generateBookPdf`와 `buildBookPdfOffsetTable`이 **동일한** 판정 함수를 통해
 * 문서 경계 공유 행·자동 빈 페이지 병합 여부를 결정해 두 경로 간 드리프트를 방지한다.
 */
export type SpreadRowCursor = {
  openRow: number | null;
  openSpread: number | null;
  openPageWidthMm: number | null;
  openUniformWidth: boolean;
  expectedNextNumber: number | null;
};

/** 빈 북 spreads 병합 커서를 만든다. */
export const createSpreadRowCursor = (): SpreadRowCursor => ({
  openRow: null,
  openSpread: null,
  openPageWidthMm: null,
  openUniformWidth: true,
  expectedNextNumber: null,
});

/** 문서의 모든 페이지가 문서 기본 폭과 동일한지 검사한다(비균일 폭 병합 겹침 방지). */
export const docHasUniformWidth = (doc: DocumentData): boolean =>
  (doc.pages ?? []).every((page) => page.width === undefined || page.width === doc.width);

/** 문서 시작 시 직전 문서의 열린 행을 닫아야 하는지 판정한다(번호 재시작 경계 보호). */
export const shouldFlushCarryBeforeDocument = (
  cursor: SpreadRowCursor,
  firstEffective: number | undefined,
): boolean => !(cursor.expectedNextNumber !== null && firstEffective === cursor.expectedNextNumber);

/** 두 행이 같은 전역 행·spread·동일 균일 페이지 폭으로 병합 가능한지 판정한다. */
export const canMergeIntoOpenRow = (
  cursor: SpreadRowCursor,
  globalRow: number,
  spread: number,
  pageWidthMm: number,
  uniformWidth = true,
): boolean =>
  cursor.openRow === globalRow &&
  cursor.openSpread === spread &&
  cursor.openPageWidthMm === pageWidthMm &&
  cursor.openUniformWidth &&
  uniformWidth;

/** 문서 종료 시 다음 문서로 이어질 기대 전역 번호를 갱신한다. */
export const advanceExpectedNextNumber = (
  cursor: SpreadRowCursor,
  lastEffective: number | undefined,
  trailingBlankPages: number,
): void => {
  if (lastEffective !== undefined) {
    cursor.expectedNextNumber = lastEffective + 1 + trailingBlankPages;
  } else if (cursor.expectedNextNumber !== null && trailingBlankPages > 0) {
    cursor.expectedNextNumber += trailingBlankPages;
  }
};

/** 열린 행 커서를 비운다. */
export const resetOpenSpreadRow = (cursor: SpreadRowCursor): void => {
  cursor.openRow = null;
  cursor.openSpread = null;
  cursor.openPageWidthMm = null;
  cursor.openUniformWidth = true;
};

/**
 * `extractPostData` / `inlineImages`가 입력 문서를 제자리 변이(`image.url = ''`)하므로
 * 원본(`docsById`, `crossRefEntries`, 호출자 메모리)을 보호하기 위한 깊은 사본을 만든다.
 */
export const cloneDocumentForExtraction = (doc: DocumentData): DocumentData =>
  structuredClone(doc);

/**
 * 북 전역 유효 번호를 각 페이지의 `pageNumber`로 주입한 작업 사본을 만든다.
 *
 * 슬롯이 지역 번호가 아니라 전역 홀짝을 따르게 하는 단일 소스다. 명시 번호가
 * 있던 문서는 결과가 같아 멱등이다.
 *
 * @param doc - 원본 문서 데이터
 * @param effectivePageNumbers - `resolveBookNumbering`이 산출한 페이지별 전역 유효 번호
 * @returns 전역 번호가 주입된 문서 사본(원본 불변)
 * @throws 없음
 * @example
 * const doc = applyGlobalPageNumbers(sourceDoc, result.effectivePageNumbers);
 * doc.pages; // 각 페이지 pageNumber = 전역 번호
 */
export const applyGlobalPageNumbers = (
  doc: DocumentData,
  effectivePageNumbers: readonly number[],
): DocumentData => {
  const pages = (doc.pages ?? []).map((page, pageIndex) => {
    const globalNumber = effectivePageNumbers[pageIndex];
    return globalNumber !== undefined ? { ...page, pageNumber: globalNumber } : page;
  });
  const { slotMode: _ignoredSlotMode, ...rest } = doc;
  return { ...rest, pages };
};

/**
 * 자동 빈 페이지의 유효 bleed를 문서 첫 페이지에서 해석한다.
 *
 * pages 모드 빈 페이지 레코드와 동일한 규칙(첫 페이지 유효 bleed)이며,
 * 페이지가 없으면 0 bleed를 반환한다.
 *
 * @param doc - 문서 데이터
 * @returns 빈 페이지에 적용할 유효 bleed
 * @throws 없음
 * @example
 * resolveBookBlankBleed({ pages: [{ bleedLeft: 3 }] }); // { left: 3, ... }
 */
export const resolveBookBlankBleed = (doc: DocumentData): BleedMm => {
  const firstPage = (doc.pages ?? [])[0];
  return firstPage !== undefined ? resolveEffectiveBleed(firstPage) : { ...DEFAULT_BLEED };
};

/**
 * 행 레코드의 bleed를 페이지 순서 기준으로 재계산한다(내부 경계 0 클램프).
 *
 * 행의 첫 페이지 좌측 bleed와 마지막 페이지 우측 bleed만 행 바깥 bleed로
 * 남기고, 나머지 내부 경계 bleed는 접힘이므로 0으로 클램프한다. 상하는
 * 전체 페이지의 최대값이다. `pages`는 `originXMm` 오름차순이어야 한다.
 *
 * @param record - 행 레코드(`pages`가 좌→우 순서)
 * @returns bleed가 정규화된 새 행 레코드
 * @throws 없음
 * @example
 * // [p0(좌 bleed 3) | p1(우 bleed 3)] → 내부 경계 0, 행 바깥 bleed 좌3/우3
 * normalizeSpreadRecordBleed(record).pages[0].bleedMm.right; // 0
 */
const TOUCH_EPSILON_MM = 0.01;

export const normalizeSpreadRecordBleed = (
  record: ExtractedSpreadRecord,
  unitPageWidthMm?: number,
): ExtractedSpreadRecord => {
  const count = record.pages.length;
  if (count === 0) return { ...record, bleedMm: { ...DEFAULT_BLEED } };
  const isTouching = (leftIdx: number, rightIdx: number): boolean => {
    const leftPage = record.pages[leftIdx];
    const rightPage = record.pages[rightIdx];
    if (leftPage === undefined || rightPage === undefined) return false;
    if (unitPageWidthMm !== undefined) {
      // Empty intermediate slot in spread >= 3 leaves a gap larger than page width.
      return Math.abs(rightPage.originXMm - leftPage.originXMm - unitPageWidthMm) <= TOUCH_EPSILON_MM;
    }
    return true;
  };
  const pages = record.pages.map((page, index) => {
    const touchesPrev = index > 0 && isTouching(index - 1, index);
    const touchesNext = index < count - 1 && isTouching(index, index + 1);
    return {
      ...page,
      bleedMm: {
        left: touchesPrev ? 0 : page.bleedMm.left,
        right: touchesNext ? 0 : page.bleedMm.right,
        top: page.bleedMm.top,
        bottom: page.bleedMm.bottom,
      },
    };
  });
  const first = record.pages[0];
  const last = record.pages[count - 1];
  const top = Math.max(...record.pages.map((page) => page.bleedMm.top));
  const bottom = Math.max(...record.pages.map((page) => page.bleedMm.bottom));
  return {
    ...record,
    pages,
    bleedMm: {
      left: first?.bleedMm.left ?? 0,
      right: last?.bleedMm.right ?? 0,
      top: Math.max(0, top),
      bottom: Math.max(0, bottom),
    },
  };
};

/**
 * 두 행 레코드를 하나의 행으로 병합한다(문서 경계 공유 행·빈 슬롯 결합).
 *
 * 페이지를 `originXMm` 오름차순으로 합치고 bleed를 재계산한다. `target`을
 * 제자리에서 갱신하고 반환한다.
 *
 * @param target - 유지할 기준 행 레코드
 * @param incoming - 뒤이어 합칠 행 레코드(더 오른쪽 슬롯)
 * @returns 병합된 `target` 레코드
 * @throws 없음
 * @example
 * // 문서 A의 [p2@0] 행 + 문서 B의 [p3@190] 행 → [p2@0, p3@190] 한 행
 * mergeSpreadRecords(carryRecord, nextDocRecord);
 */
export const mergeSpreadRecords = (
  target: ExtractedSpreadRecord,
  incoming: ExtractedSpreadRecord,
  unitPageWidthMm?: number,
): ExtractedSpreadRecord => {
  const combined = [
    ...target.pages.map((page, index) => ({ page, number: target.pageNumbers[index] })),
    ...incoming.pages.map((page, index) => ({ page, number: incoming.pageNumbers[index] })),
  ].sort((a, b) => a.page.originXMm - b.page.originXMm);
  const merged = normalizeSpreadRecordBleed(
    {
      kind: 'spread',
      widthMm: Math.max(target.widthMm, incoming.widthMm),
      heightMm: Math.max(target.heightMm, incoming.heightMm),
      bleedMm: { ...DEFAULT_BLEED },
      pages: combined.map((item) => item.page),
      crossPageSnippets: [...target.crossPageSnippets, ...incoming.crossPageSnippets],
      pageNumbers: combined.map((item) => item.number ?? 0),
    },
    unitPageWidthMm,
  );
  target.widthMm = merged.widthMm;
  target.heightMm = merged.heightMm;
  target.bleedMm = merged.bleedMm;
  target.pages = merged.pages;
  target.crossPageSnippets = merged.crossPageSnippets;
  target.pageNumbers = merged.pageNumbers;
  return target;
};

/**
 * 행 레코드에 자동 빈 페이지를 빈 슬롯에 추가한다.
 *
 * 빈 페이지 bleed는 문서 유효 bleed이며, 내부 경계에 놓이면 정규화에서
 * 0으로 클램프된다. `target`을 제자리에서 갱신하고 반환한다.
 *
 * @param target - 대상 행 레코드
 * @param params - 빈 페이지 배치 정보(행 로컬 원점·문서 치수·유효 bleed·번호)
 * @returns 빈 페이지가 추가된 `target` 레코드
 * @throws 없음
 * @example
 * appendBlankPageToSpreadRecord(record, {
 *   originXMm: 190, docWidth: 190, docHeight: 260, bleedMm, pageNumber: 4,
 * });
 */
export const appendBlankPageToSpreadRecord = (
  target: ExtractedSpreadRecord,
  params: {
    originXMm: number;
    docWidth: number;
    docHeight: number;
    bleedMm: BleedMm;
    pageNumber: number;
  },
): ExtractedSpreadRecord =>
  mergeSpreadRecords(
    target,
    {
      kind: 'spread',
      widthMm: params.originXMm + params.docWidth,
      heightMm: params.docHeight,
      bleedMm: { ...params.bleedMm },
      pages: [{ originXMm: params.originXMm, bleedMm: { ...params.bleedMm }, postData: [] }],
      crossPageSnippets: [],
      pageNumbers: [params.pageNumber],
    },
    params.docWidth,
  );

/**
 * 독립 자동 빈 페이지 행 레코드를 만든다(`spreadPages === 1` 등).
 *
 * @param params - 빈 페이지 배치 정보(행 로컬 원점·문서 치수·유효 bleed·번호)
 * @returns 빈 페이지만 담은 행 레코드
 * @throws 없음
 * @example
 * createBlankSpreadRecord({ originXMm: 0, docWidth: 190, docHeight: 260, bleedMm, pageNumber: 4 });
 */
export const createBlankSpreadRecord = (params: {
  originXMm: number;
  docWidth: number;
  docHeight: number;
  bleedMm: BleedMm;
  pageNumber: number;
  spread?: number;
}): ExtractedSpreadRecord => {
  const minSpreadWidth =
    params.spread !== undefined && Number.isFinite(params.spread)
      ? Math.max(1, Math.floor(params.spread)) * params.docWidth
      : 0;
  return normalizeSpreadRecordBleed({
    kind: 'spread',
    widthMm: Math.max(minSpreadWidth, params.originXMm + params.docWidth),
    heightMm: params.docHeight,
    bleedMm: { ...params.bleedMm },
    pages: [{ originXMm: params.originXMm, bleedMm: { ...params.bleedMm }, postData: [] }],
    crossPageSnippets: [],
    pageNumbers: [params.pageNumber],
  });
};

