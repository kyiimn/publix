import { describe, expect, it } from 'vitest';
import type { DocumentData } from 'layout-element/engine';
import type { BleedMm, ExtractedSpreadRecord } from '../document-pdf/extract-post-data.js';
import {
  appendBlankPageToSpreadRecord,
  applyGlobalPageNumbers,
  cloneDocumentForExtraction,
  createBlankSpreadRecord,
  mergeSpreadRecords,
  normalizeSpreadRecordBleed,
  resolveBookBlankBleed,
} from './spread-row-plan.js';

const bleed = (left: number, top: number, right: number, bottom: number): BleedMm => ({
  left,
  top,
  right,
  bottom,
});

const pageRecord = (
  widthMm: number,
  pages: Array<{ originXMm: number; bleedMm: BleedMm; pageNumber: number }>,
): ExtractedSpreadRecord => ({
  kind: 'spread',
  widthMm,
  heightMm: 260,
  bleedMm: bleed(0, 0, 0, 0),
  pages: pages.map((p) => ({ originXMm: p.originXMm, bleedMm: p.bleedMm, postData: [] })),
  crossPageSnippets: [],
  pageNumbers: pages.map((p) => p.pageNumber),
});

describe('spread-row-plan', () => {
  it('applyGlobalPageNumbers: 전역 번호를 주입하고 원본 문서를 변이하지 않는다', () => {
    const page = (id: string) => ({
      id,
      width: 100,
      height: 150,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
    });
    const doc: DocumentData = {
      id: 'doc',
      width: 100,
      height: 150,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
      pages: [page('p0'), page('p1')],
    };
    const injected = applyGlobalPageNumbers(doc, [4, 5]);
    expect(injected.pages?.map((p) => p.pageNumber)).toEqual([4, 5]);
    expect(doc.pages?.map((p) => p.pageNumber)).toEqual([undefined, undefined]);
    expect(injected).not.toBe(doc);
  });

  it('normalizeSpreadRecordBleed: 내부 경계 bleed를 0으로 클램프하고 바깥 bleed를 유지한다', () => {
    const record = pageRecord(200, [
      { originXMm: 0, bleedMm: bleed(3, 3, 3, 3), pageNumber: 2 },
      { originXMm: 100, bleedMm: bleed(3, 3, 3, 3), pageNumber: 3 },
    ]);
    const normalized = normalizeSpreadRecordBleed(record);
    expect(normalized.pages[0]?.bleedMm).toEqual(bleed(3, 3, 0, 3));
    expect(normalized.pages[1]?.bleedMm).toEqual(bleed(0, 3, 3, 3));
    expect(normalized.bleedMm).toEqual(bleed(3, 3, 3, 3));
  });

  it('normalizeSpreadRecordBleed: 단일 페이지는 bleed를 그대로 유지한다', () => {
    const record = pageRecord(100, [{ originXMm: 0, bleedMm: bleed(2, 4, 5, 6), pageNumber: 1 }]);
    const normalized = normalizeSpreadRecordBleed(record);
    expect(normalized.pages[0]?.bleedMm).toEqual(bleed(2, 4, 5, 6));
    expect(normalized.bleedMm).toEqual(bleed(2, 4, 5, 6));
  });

  it('mergeSpreadRecords: 같은 전역 행의 두 문서 레코드를 페이지 순서로 병합하고 bleed를 재계산한다', () => {
    const target = pageRecord(100, [{ originXMm: 0, bleedMm: bleed(2, 1, 7, 2), pageNumber: 2 }]);
    const incoming = pageRecord(200, [{ originXMm: 100, bleedMm: bleed(9, 5, 4, 3), pageNumber: 3 }]);
    const merged = mergeSpreadRecords(target, incoming);
    expect(merged).toBe(target);
    expect(merged.widthMm).toBe(200);
    expect(merged.heightMm).toBe(260);
    expect(merged.pageNumbers).toEqual([2, 3]);
    expect(merged.pages.map((p) => p.originXMm)).toEqual([0, 100]);
    // 내부 경계(왼쪽 페이지 우측·오른쪽 페이지 좌측)는 0, 행 바깥 bleed만 유지
    expect(merged.pages[0]?.bleedMm).toEqual(bleed(2, 1, 0, 2));
    expect(merged.pages[1]?.bleedMm).toEqual(bleed(0, 5, 4, 3));
    expect(merged.bleedMm).toEqual(bleed(2, 5, 4, 3));
  });

  it('mergeSpreadRecords: 높이·스니펫·페이지 번호를 합치고 originXMm 순으로 정렬한다', () => {
    const target = pageRecord(100, [{ originXMm: 0, bleedMm: bleed(0, 0, 0, 0), pageNumber: 2 }]);
    const incoming: ExtractedSpreadRecord = {
      ...pageRecord(100, [{ originXMm: 100, bleedMm: bleed(0, 0, 0, 0), pageNumber: 3 }]),
      heightMm: 300,
      crossPageSnippets: [
        {
          frameId: 'f1',
          widthMm: 50,
          heightMm: 20,
          zIndex: 5,
          deltaXMm: 100,
          deltaYMm: 0,
          items: [],
        },
      ],
    };
    const merged = mergeSpreadRecords(target, incoming);
    expect(merged.heightMm).toBe(300);
    expect(merged.crossPageSnippets).toHaveLength(1);
    expect(merged.crossPageSnippets[0]?.deltaXMm).toBe(100);
  });

  it('appendBlankPageToSpreadRecord: 빈 슬롯에 빈 페이지를 추가하고 행 폭·높이를 확장한다', () => {
    const target = pageRecord(100, [{ originXMm: 0, bleedMm: bleed(2, 2, 7, 2), pageNumber: 2 }]);
    const appended = appendBlankPageToSpreadRecord(target, {
      originXMm: 100,
      docWidth: 100,
      docHeight: 300,
      bleedMm: bleed(3, 3, 3, 3),
      pageNumber: 4,
    });
    expect(appended.pages).toHaveLength(2);
    expect(appended.pages[1]?.originXMm).toBe(100);
    expect(appended.widthMm).toBe(200);
    expect(appended.heightMm).toBe(300);
    expect(appended.pageNumbers).toEqual([2, 4]);
    expect(appended.pages[0]?.bleedMm.right).toBe(0);
    expect(appended.pages[1]?.bleedMm.left).toBe(0);
    expect(appended.bleedMm).toEqual(bleed(2, 3, 3, 3));
  });

  it('createBlankSpreadRecord: 독립 빈 행을 만들고 bleed 정규화를 적용한다', () => {
    const record = createBlankSpreadRecord({
      originXMm: 200,
      docWidth: 100,
      docHeight: 150,
      bleedMm: bleed(3, 4, 5, 6),
      pageNumber: 7,
    });
    expect(record.kind).toBe('spread');
    expect(record.widthMm).toBe(300);
    expect(record.heightMm).toBe(150);
    expect(record.pages).toEqual([
      { originXMm: 200, bleedMm: bleed(3, 4, 5, 6), postData: [] },
    ]);
    expect(record.bleedMm).toEqual(bleed(3, 4, 5, 6));
    expect(record.pageNumbers).toEqual([7]);
  });

  it('createBlankSpreadRecord: spread 지정 시 전체 스프레드 폭을 유지한다', () => {
    const record = createBlankSpreadRecord({
      originXMm: 0,
      docWidth: 190,
      docHeight: 260,
      bleedMm: bleed(3, 3, 3, 3),
      pageNumber: 6,
      spread: 3,
    });
    expect(record.widthMm).toBe(570);
  });

  it('normalizeSpreadRecordBleed: sp>=3 비인접 슬롯(중간 빈 슬롯)은 안쪽 bleed를 0으로 클램프하지 않는다', () => {
    const sparse = pageRecord(100, [
      { originXMm: 0, bleedMm: bleed(3, 3, 3, 3), pageNumber: 2 },
      { originXMm: 200, bleedMm: bleed(3, 3, 3, 3), pageNumber: 4 },
    ]);
    const normalized = normalizeSpreadRecordBleed(sparse, 100);
    expect(normalized.pages[0]?.bleedMm.right).toBe(3);
    expect(normalized.pages[1]?.bleedMm.left).toBe(3);
  });

  it('cloneDocumentForExtraction & applyGlobalPageNumbers: 원본 변이 방지 및 slotMode 제거', () => {
    const original: DocumentData = {
      id: 'd1',
      width: 100,
      height: 150,
      columns: 1,
      gap: 0,
      slotMode: 'positional',
      paragraphStyle: {},
      textStyle: {},
      pages: [
        {
          id: 'p1',
          width: 100,
          height: 150,
          columns: 1,
          gap: 0,
          paragraphStyle: {},
          textStyle: {},
          children: [],
        },
      ],
    };
    const cloned = cloneDocumentForExtraction(original);
    const globalDoc = applyGlobalPageNumbers(cloned, [6]);
    expect('slotMode' in globalDoc).toBe(false);
    expect(globalDoc.pages?.[0]?.pageNumber).toBe(6);
    expect(original.slotMode).toBe('positional');
    expect(original.pages?.[0]?.pageNumber).toBeUndefined();
    expect(cloned.pages?.[0]?.children).not.toBe(original.pages?.[0]?.children);
  });

  it('resolveBookBlankBleed: 첫 페이지의 유효 bleed를 사용하고 페이지가 없으면 0을 반환한다', () => {
    const doc: DocumentData = {
      id: 'doc',
      width: 100,
      height: 150,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
      pages: [
        {
          width: 100,
          height: 150,
          columns: 1,
          gap: 0,
          paragraphStyle: {},
          textStyle: {},
          bleedLeft: 3,
          bleedTop: 2,
        },
      ],
    };
    expect(resolveBookBlankBleed(doc)).toEqual(bleed(3, 2, 0, 0));
    expect(resolveBookBlankBleed({ ...doc, pages: [] })).toEqual(bleed(0, 0, 0, 0));
  });
});
