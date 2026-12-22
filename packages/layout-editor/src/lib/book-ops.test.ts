import { describe, expect, it } from 'vitest';
import type { BookOp } from '@publix/dto';
import type { BookData, BookDocumentEntry } from 'layout-element/react';
import {
  addBookDocument,
  applyBookManifestOp,
  moveBookDocument,
  removeBookDocument,
  reorderBookDocuments,
  resolveBookStyleSourceId,
  setBookStyleSource,
} from './book-ops';

const entry = (id: string): BookDocumentEntry => ({ id, title: id, sourceRef: `${id}.pubx` });

const makeBook = (ids: string[], styleSource?: string): BookData => ({
  id: 'book-1',
  name: 'Book',
  documents: ids.map(entry),
  ...(styleSource !== undefined && { styleSourceDocumentId: styleSource }),
});

describe('addBookDocument', () => {
  it('index 없이 추가하면 끝에 붙는다', () => {
    const next = addBookDocument(makeBook(['d1']), entry('d2'));
    expect(next.documents.map((d) => d.id)).toEqual(['d1', 'd2']);
  });

  it('index를 지정하면 그 위치에 끼워 넣고 범위를 벗어나면 클램프한다', () => {
    const book = makeBook(['d1', 'd2']);
    expect(addBookDocument(book, entry('d0'), 0).documents.map((d) => d.id)).toEqual(['d0', 'd1', 'd2']);
    expect(addBookDocument(book, entry('d9'), 99).documents.map((d) => d.id)).toEqual(['d1', 'd2', 'd9']);
    expect(addBookDocument(book, entry('dneg'), -1).documents.map((d) => d.id)).toEqual(['dneg', 'd1', 'd2']);
  });

  it('같은 id의 기존 문서는 제거 후 새 엔트리로 대체한다', () => {
    const book = makeBook(['d1', 'd2']);
    const replaced = addBookDocument(book, { ...entry('d2'), title: 'D2-renamed' });
    expect(replaced.documents.map((d) => d.id)).toEqual(['d1', 'd2']);
    expect(replaced.documents[1]?.title).toBe('D2-renamed');
  });
});

describe('removeBookDocument', () => {
  it('문서를 제거하고 스타일 소스가 제거 대상이면 첫 남은 문서로 치유한다', () => {
    const next = removeBookDocument(makeBook(['d1', 'd2', 'd3'], 'd1'), 'd1');
    expect(next.documents.map((d) => d.id)).toEqual(['d2', 'd3']);
    expect(next.styleSourceDocumentId).toBe('d2');
  });

  it('마지막 문서를 제거하면 styleSourceDocumentId 필드를 삭제한다', () => {
    const next = removeBookDocument(makeBook(['d1'], 'd1'), 'd1');
    expect(next.documents).toEqual([]);
    expect('styleSourceDocumentId' in next).toBe(false);
  });

  it('스타일 소스가 아닌 문서를 제거하면 소스를 유지한다', () => {
    const next = removeBookDocument(makeBook(['d1', 'd2'], 'd1'), 'd2');
    expect(next.styleSourceDocumentId).toBe('d1');
  });
});

describe('reorderBookDocuments', () => {
  it('부분 순서를 적용하고 언급되지 않은 문서는 뒤에 붙인다', () => {
    const next = reorderBookDocuments(makeBook(['d1', 'd2', 'd3']), ['d3']);
    expect(next.documents.map((d) => d.id)).toEqual(['d3', 'd1', 'd2']);
  });

  it('모르는 id는 무시하고 중복 id는 한 번만 반영한다', () => {
    const next = reorderBookDocuments(makeBook(['d1', 'd2']), ['ghost', 'd2', 'd2', 'd1']);
    expect(next.documents.map((d) => d.id)).toEqual(['d2', 'd1']);
  });
});

describe('moveBookDocument', () => {
  it('문서를 목표 인덱스로 이동한다', () => {
    const next = moveBookDocument(makeBook(['d1', 'd2', 'd3']), 'd1', 2);
    expect(next.documents.map((d) => d.id)).toEqual(['d2', 'd3', 'd1']);
  });

  it('없는 id는 같은 북을 그대로 반환하고 범위를 벗어나면 클램프한다', () => {
    const book = makeBook(['d1', 'd2']);
    expect(moveBookDocument(book, 'ghost', 1)).toBe(book);
    expect(moveBookDocument(book, 'd1', 99).documents.map((d) => d.id)).toEqual(['d2', 'd1']);
    expect(moveBookDocument(book, 'd2', -5).documents.map((d) => d.id)).toEqual(['d2', 'd1']);
  });
});

describe('setBookStyleSource', () => {
  it('멤버 문서를 소스로 지정한다', () => {
    expect(setBookStyleSource(makeBook(['d1', 'd2'], 'd1'), 'd2').styleSourceDocumentId).toBe('d2');
  });

  it('북에 없는 문서를 지정하면 throw한다', () => {
    expect(() => setBookStyleSource(makeBook(['d1']), 'ghost')).toThrow(
      /Style source document is not part of the book/,
    );
  });
});

describe('resolveBookStyleSourceId', () => {
  it('유효한 styleSourceDocumentId를 반환하고 무효하면 첫 문서로 폴백한다', () => {
    expect(resolveBookStyleSourceId(makeBook(['d1', 'd2'], 'd2'))).toBe('d2');
    expect(resolveBookStyleSourceId(makeBook(['d1', 'd2'], 'gone'))).toBe('d1');
    expect(resolveBookStyleSourceId(makeBook(['d1', 'd2']))).toBe('d1');
  });

  it('문서가 없으면 null을 반환한다', () => {
    expect(resolveBookStyleSourceId(makeBook([]))).toBeNull();
  });
});

describe('applyBookManifestOp', () => {
  it('book.addDocument를 적용한다', () => {
    const op: BookOp = {
      op: 'book.addDocument',
      document: { id: 'd3', title: 'D3', sourceRef: 'd3.pubx' },
      index: 1,
    };
    const next = applyBookManifestOp(makeBook(['d1', 'd2']), op);
    expect(next.documents.map((d) => d.id)).toEqual(['d1', 'd3', 'd2']);
  });

  it('book.removeDocument·book.reorderDocuments·book.setStyleSource를 적용한다', () => {
    const book = makeBook(['d1', 'd2', 'd3'], 'd1');
    const removed = applyBookManifestOp(book, { op: 'book.removeDocument', documentId: 'd2' });
    expect(removed.documents.map((d) => d.id)).toEqual(['d1', 'd3']);
    const reordered = applyBookManifestOp(book, { op: 'book.reorderDocuments', orderedDocumentIds: ['d3', 'd1', 'd2'] });
    expect(reordered.documents.map((d) => d.id)).toEqual(['d3', 'd1', 'd2']);
    expect(applyBookManifestOp(book, { op: 'book.setStyleSource', documentId: 'd3' }).styleSourceDocumentId).toBe('d3');
  });

  it('book.setNumberingOptions를 적용한다', () => {
    const numberingOptions = { pageOrder: 'continue-on-next-odd' as const, insertBlankPage: true };
    const next = applyBookManifestOp(makeBook(['d1']), { op: 'book.setNumberingOptions', numberingOptions });
    expect(next.numberingOptions).toEqual(numberingOptions);
  });

  it('파이프라인 op(synchronize/updateAll)는 북을 그대로 반환한다', () => {
    const book = makeBook(['d1', 'd2']);
    expect(applyBookManifestOp(book, { op: 'book.synchronize' })).toBe(book);
    expect(applyBookManifestOp(book, { op: 'book.updateAll' })).toBe(book);
  });
});
