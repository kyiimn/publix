/**
 * 북 통합 PDF 문서별 물리 페이지/스프레드 오프셋 계산 및 링크/아웃라인
 * 글로벌 인덱스 리매핑 순수 함수.
 *
 * @file packages/pdf-renderer/src/book-pdf/book-pdf-offsets.ts
 */

import { createLogger } from '@publix/core';
import { buildRowTable, pageSpreadRowOf, type BookResolvedNumbering, type DocumentData } from 'layout-element/engine';
import type { PdfLinkAnnotationSpec, PdfOutlineNodeSpec } from '../document-pdf/render-pdf.js';
import {
  advanceExpectedNextNumber,
  applyGlobalPageNumbers,
  canMergeIntoOpenRow,
  createSpreadRowCursor,
  docHasUniformWidth,
  resetOpenSpreadRow,
  shouldFlushCarryBeforeDocument,
} from './spread-row-plan.js';

const logger = createLogger('BookPdfOffsets');

export type BookPdfDocumentOffset = {
  documentId: string;
  documentIndex: number;
  /**
   * 이 문서의 첫 레코드(페이지 또는 스프레드 행)의 0-based 글로벌 인덱스.
   * spreads 모드에서 직전 문서와 같은 전역 행을 공유하면 그 공유 레코드의 인덱스다.
   */
  startOffset: number;
  /** 이 문서가 방출하는 레코드 수(자동 빈 페이지 포함, spreads는 로컬 행 + 독립 빈 행) */
  emittedCount: number;
  /** spreads 모드: 문서 로컬 행 인덱스(방출 순서) → 글로벌 PDF 레코드 인덱스 */
  rowToPdfIndex?: Map<number, number>;
  /** spreads 모드: 문서 로컬 페이지 인덱스 → 글로벌 PDF 레코드 인덱스 */
  pageToPdfIndex?: Map<number, number>;
};

export type BookPdfOffsetTable = {
  entries: BookPdfDocumentOffset[];
  byDocumentId: Map<string, BookPdfDocumentOffset>;
  totalCount: number;
};

/** spreads 문서 하나의 전역 행 배치 계획. */
type SpreadDocRows = {
  spread: number;
  /** 점유된 전역 행(오름차순) — 로컬 행 인덱스 = 배열 인덱스 */
  sortedRows: number[];
  /** 문서 로컬 페이지 인덱스 → 로컬 행 인덱스 */
  pageToLocalRow: Map<number, number>;
};

const computeSpreadDocRows = (doc: DocumentData, effectivePageNumbers: readonly number[]): SpreadDocRows => {
  const spread = Math.max(1, Math.floor(doc.spreadPages ?? 1));
  const globalDoc = applyGlobalPageNumbers(doc, effectivePageNumbers);
  const pages = globalDoc.pages ?? [];
  if (pages.length === 0) {
    return { spread, sortedRows: [], pageToLocalRow: new Map() };
  }
  const table = buildRowTable(
    {
      width: doc.width,
      height: doc.height,
      spread,
      ...(doc.paragraphStyle !== undefined && { paragraphStyle: doc.paragraphStyle }),
      ...(doc.textStyle !== undefined && { textStyle: doc.textStyle }),
    },
    pages,
  );
  const sortedRows = [...new Set([...table.values()].map((entry) => entry.row))].sort((a, b) => a - b);
  const localRowOfGlobal = new Map(sortedRows.map((row, index) => [row, index] as const));
  const pageToLocalRow = new Map<number, number>();
  for (const entry of table.values()) {
    const localRow = localRowOfGlobal.get(entry.row);
    if (localRow !== undefined) pageToLocalRow.set(entry.pageIndex, localRow);
  }
  return { spread, sortedRows, pageToLocalRow };
};

/**
 * 문서의 출력 레코드 모드(pages/spreads)를 해석한다.
 *
 * @param doc - 문서 데이터(선택)
 * @param override - 호스트가 강제할 출력 모드(선택)
 * @returns 유효 출력 모드
 */
export const resolveDocumentRecordMode = (
  doc: DocumentData | undefined,
  override?: 'pages' | 'spreads',
): 'pages' | 'spreads' => override ?? doc?.outputMode ?? 'pages';

/**
 * 북 번호 계산 결과와 문서 데이터로 문서별 글로벌 레코드 오프셋 테이블을 만든다.
 *
 * spreads 모드는 `generateBookPdf`와 동일한 규칙으로 전역 행을 시뮬레이션한다:
 * 전역 번호가 이어지는 문서 경계에서 같은 행이면 하나의 레코드로 병합하고,
 * 자동 빈 페이지는 전역 번호 슬롯이 열린 행과 같으면 병합·다르면 새 레코드가 된다.
 * 번호가 재시작(start-at 등)되는 경계에서는 병합하지 않는다.
 *
 * @param numbering - `resolveBookNumbering` 결과
 * @param docsById - 문서 ID → 문서 데이터 맵
 * @param outputModeOverride - 모든 문서에 강제할 출력 모드(선택)
 * @returns 문서별 오프셋 테이블
 * @throws 없음
 */
export const buildBookPdfOffsetTable = (
  numbering: BookResolvedNumbering,
  docsById: ReadonlyMap<string, DocumentData>,
  outputModeOverride?: 'pages' | 'spreads',
): BookPdfOffsetTable => {
  let recordCount = 0;
  const cursor = createSpreadRowCursor();
  const entries: BookPdfDocumentOffset[] = [];
  const byDocumentId = new Map<string, BookPdfDocumentOffset>();

  for (const result of numbering.documents) {
    const doc = docsById.get(result.documentId);
    if (doc === undefined) {
      resetOpenSpreadRow(cursor);
      cursor.expectedNextNumber = null;
      const skipped: BookPdfDocumentOffset = {
        documentId: result.documentId,
        documentIndex: result.documentIndex,
        startOffset: recordCount,
        emittedCount: 0,
      };
      entries.push(skipped);
      byDocumentId.set(result.documentId, skipped);
      continue;
    }
    const mode = resolveDocumentRecordMode(doc, outputModeOverride);
    const uniformWidth = docHasUniformWidth(doc);
    const pageCount = result.effectivePageNumbers.length;
    const lastEffective = result.effectivePageNumbers[pageCount - 1];
    const firstEffective = result.effectivePageNumbers[0];

    if (mode === 'spreads') {
      const { spread, sortedRows, pageToLocalRow } = computeSpreadDocRows(
        doc,
        result.effectivePageNumbers,
      );
      const flushEffective =
        firstEffective !== undefined
          ? firstEffective
          : result.trailingBlankPages === 1 && cursor.expectedNextNumber !== null
            ? cursor.expectedNextNumber
            : undefined;
      if (shouldFlushCarryBeforeDocument(cursor, flushEffective)) {
        resetOpenSpreadRow(cursor);
      }

      const startOffset = recordCount;
      let firstRowMerged = false;
      const rowToPdfIndex = new Map<number, number>();
      for (let localRow = 0; localRow < sortedRows.length; localRow++) {
        const globalRow = sortedRows[localRow] ?? 0;
        let pdfIndex: number;
        if (
          localRow === 0 &&
          canMergeIntoOpenRow(cursor, globalRow, spread, doc.width, uniformWidth)
        ) {
          pdfIndex = recordCount - 1;
          firstRowMerged = true;
        } else {
          pdfIndex = recordCount;
          recordCount++;
        }
        rowToPdfIndex.set(localRow, pdfIndex);
        cursor.openRow = globalRow;
        cursor.openSpread = spread;
        cursor.openPageWidthMm = doc.width;
        cursor.openUniformWidth = uniformWidth;
      }
      const pageToPdfIndex = new Map<number, number>();
      for (const [pageIndex, localRow] of pageToLocalRow) {
        const pdfIndex = rowToPdfIndex.get(localRow);
        if (pdfIndex !== undefined) pageToPdfIndex.set(pageIndex, pdfIndex);
      }

      let emittedCount = sortedRows.length;
      const blankNumber =
        result.trailingBlankPages === 1
          ? lastEffective !== undefined
            ? lastEffective + 1
            : cursor.expectedNextNumber
          : null;
      if (result.trailingBlankPages === 1 && blankNumber !== null) {
        const slot = pageSpreadRowOf(blankNumber, spread);
        if (!canMergeIntoOpenRow(cursor, slot.row, spread, doc.width, uniformWidth)) {
          recordCount++;
          emittedCount++;
          cursor.openRow = slot.row;
          cursor.openSpread = spread;
          cursor.openPageWidthMm = doc.width;
          cursor.openUniformWidth = uniformWidth;
        }
      }
      const entry: BookPdfDocumentOffset = {
        documentId: result.documentId,
        documentIndex: result.documentIndex,
        startOffset: firstRowMerged ? startOffset - 1 : startOffset,
        emittedCount,
        rowToPdfIndex,
        pageToPdfIndex,
      };
      entries.push(entry);
      byDocumentId.set(result.documentId, entry);
      advanceExpectedNextNumber(cursor, lastEffective, result.trailingBlankPages);
    } else {
      resetOpenSpreadRow(cursor);
      const startOffset = recordCount;
      const emittedCount = pageCount + result.trailingBlankPages;
      recordCount += emittedCount;
      const entry: BookPdfDocumentOffset = {
        documentId: result.documentId,
        documentIndex: result.documentIndex,
        startOffset,
        emittedCount,
      };
      entries.push(entry);
      byDocumentId.set(result.documentId, entry);
      advanceExpectedNextNumber(cursor, lastEffective, result.trailingBlankPages);
    }
  }
  return { entries, byDocumentId, totalCount: recordCount };
};

/**
 * 문서 로컬 인덱스(행 또는 페이지)를 글로벌 PDF 인덱스로 변환한다.
 *
 * @param entry - 대상 문서 오프셋 엔트리
 * @param localIndex - 로컬 행 인덱스(spreads 링크/아웃라인) 또는 로컬 페이지 인덱스
 * @param kind - `'row'`는 spreads 로컬 행, `'page'`는 로컬 페이지 인덱스
 * @returns 글로벌 PDF 레코드 인덱스
 * @throws 없음
 */
const mapLocalIndexToPdf = (
  entry: BookPdfDocumentOffset | undefined,
  localIndex: number,
  kind: 'row' | 'page',
): number => {
  if (entry === undefined) return localIndex;
  const map = kind === 'row' ? entry.rowToPdfIndex : entry.pageToPdfIndex;
  const mapped = map?.get(localIndex);
  if (mapped !== undefined) return mapped;
  if (map !== undefined) {
    logger.warn('Missing spreads offset lookup; falling back to startOffset + localIndex', {
      documentId: entry.documentId,
      localIndex,
      kind,
    });
  }
  return entry.startOffset + localIndex;
};

/**
 * 문서 로컬 링크 어노테이션의 source/target 인덱스를 글로벌 PDF 인덱스로 리매핑한다.
 *
 * spreads 모드에서 source와 동일 문서 타깃은 `extractPostData`가 로컬 행 인덱스로
 * 변환해 두었고, 타 문서 타깃(`targetDocumentId` 지정)은 대상 문서의 로컬 페이지
 * 인덱스를 유지하므로 대상 문서의 페이지→글로벌 레코드 매핑으로 변환한다.
 *
 * @param links - 문서 하나의 링크 어노테이션(로컬 인덱스)
 * @param offsets - 북 오프셋 테이블
 * @param sourceDocumentId - 소스 문서 ID
 * @returns 글로벌 인덱스로 보정된 링크 목록
 * @throws 없음
 */
export const remapBookPdfLinkAnnotations = (
  links: readonly PdfLinkAnnotationSpec[],
  offsets: BookPdfOffsetTable,
  sourceDocumentId: string,
): PdfLinkAnnotationSpec[] => {
  const src = offsets.byDocumentId.get(sourceDocumentId);
  if (src === undefined) return [...links];
  return links.map((link) => {
    const sourcePageIndex = mapLocalIndexToPdf(src, link.sourcePageIndex, 'row');
    const targetDocId = link.targetDocumentId ?? sourceDocumentId;
    const dst = offsets.byDocumentId.get(targetDocId);
    if (dst === undefined) {
      return { ...link, sourcePageIndex };
    }
    const targetKind = link.targetDocumentId !== undefined ? 'page' : 'row';
    return {
      ...link,
      sourcePageIndex,
      targetPageIndex: mapLocalIndexToPdf(dst, link.targetPageIndex, targetKind),
    };
  });
};

/**
 * 문서 로컬 아웃라인 노드의 pageIndex를 글로벌 PDF 인덱스로 리매핑한다.
 *
 * spreads 모드에서 같은 문서를 가리키는 노드의 `pageIndex`는 로컬 행 인덱스이고,
 * 다른 문서를 가리키는 노드(`documentId`가 소스와 다름)는 대상 문서의 로컬 페이지
 * 인덱스다.
 *
 * @param outlines - 문서 하나의 아웃라인 노드(로컬 인덱스)
 * @param offsets - 북 오프셋 테이블
 * @param sourceDocumentId - 소스 문서 ID
 * @returns 글로벌 인덱스로 보정된 아웃라인 노드 목록
 * @throws 없음
 */
export const remapBookPdfOutlines = (
  outlines: readonly PdfOutlineNodeSpec[],
  offsets: BookPdfOffsetTable,
  sourceDocumentId: string,
): PdfOutlineNodeSpec[] =>
  outlines.map((node) => {
    const docId = node.documentId ?? sourceDocumentId;
    const entry = offsets.byDocumentId.get(docId);
    const crossDocument = node.documentId !== undefined && node.documentId !== sourceDocumentId;
    const pageIndex = mapLocalIndexToPdf(entry, node.pageIndex, crossDocument ? 'page' : 'row');
    return {
      ...node,
      pageIndex,
      ...(node.children !== undefined && {
        children: remapBookPdfOutlines(node.children, offsets, sourceDocumentId),
      }),
    };
  });
