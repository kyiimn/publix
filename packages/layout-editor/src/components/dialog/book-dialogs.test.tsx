import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BookData, DocumentData } from 'layout-element/react';
import { BookProvider, type BookHostAdapter } from '../../contexts/book-context';
import { BookNumberingDialog } from './book-numbering-dialog';
import { BookDocumentNumberingDialog } from './book-document-numbering-dialog';
import { BookSyncDialog } from './book-sync-dialog';

afterEach(() => {
  cleanup();
});

const makeBook = (): BookData => ({
  id: 'b1',
  name: 'Book',
  documents: [
    { id: 'd1', title: 'D1', sourceRef: 'd1' },
    { id: 'd2', title: 'D2', sourceRef: 'd2' },
  ],
  styleSourceDocumentId: 'd1',
});

const makeAdapter = (
  book: BookData,
  loadDocument?: (id: string) => Promise<DocumentData | null>,
): BookHostAdapter => ({
  book,
  activeDocumentId: 'd1',
  loadDocument: loadDocument ?? vi.fn(async (_id: string) => null as DocumentData | null),
  saveDocument: vi.fn(async (_id: string, _data: DocumentData) => undefined),
  saveBook: vi.fn(async (_book: BookData) => undefined),
  openDocument: vi.fn(async (_id: string) => undefined),
});

const selectOption = (triggerName: string, optionName: string): void => {
  fireEvent.click(screen.getByRole('combobox', { name: triggerName }));
  const option = screen.getByRole('option', { name: optionName });
  fireEvent.pointerDown(option);
  fireEvent.click(option);
};

describe('BookNumberingDialog', () => {
  it('saves numbering options and displays Korean labels in SelectValue', async () => {
    const book = makeBook();
    const adapter = makeAdapter(book);
    render(
      <BookProvider adapter={adapter}>
        <BookNumberingDialog open onOpenChange={vi.fn()} />
      </BookProvider>,
    );
    expect(screen.getByRole('combobox', { name: '페이지 번호 연속 규칙' }).textContent).toContain(
      '이전 문서에서 계속',
    );
    selectOption('페이지 번호 연속 규칙', '다음 홀수 쪽에서 시작');
    expect(screen.getByRole('combobox', { name: '페이지 번호 연속 규칙' }).textContent).toContain(
      '다음 홀수 쪽에서 시작',
    );
    expect(screen.queryByText('continue-on-next-odd')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => {
      expect(adapter.saveBook).toHaveBeenCalledWith(
        expect.objectContaining({
          numberingOptions: expect.objectContaining({
            pageOrder: 'continue-on-next-odd',
            pageCountScope: 'book',
          }),
        }),
      );
    });
  });
});

describe('BookDocumentNumberingDialog', () => {
  it('saves start-at, roman format and prefix overrides', async () => {
    const book = makeBook();
    const adapter = makeAdapter(book);
    render(
      <BookProvider adapter={adapter}>
        <BookDocumentNumberingDialog open onOpenChange={vi.fn()} documentId="d1" />
      </BookProvider>,
    );
    selectOption('페이지 번호 모드', '지정');
    fireEvent.change(screen.getByLabelText('시작 페이지 번호'), { target: { value: '3' } });
    selectOption('페이지 번호 서식', 'i, ii, iii');
    fireEvent.change(screen.getByLabelText('페이지 번호 접두사'), { target: { value: 'A-' } });

    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => {
      const saved = (adapter.saveBook as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as BookData;
      expect(saved.documents[0]?.numbering).toEqual({
        pageMode: 'start-at',
        startPageNumber: 3,
        pageNumberFormat: 'lower-roman',
        pageNumberPrefix: 'A-',
      });
    });
  });

  it('omits includePrefixInPageNumbers by default and saves false when unchecked', async () => {
    const book = makeBook();
    const adapter = makeAdapter(book);
    render(
      <BookProvider adapter={adapter}>
        <BookDocumentNumberingDialog open onOpenChange={vi.fn()} documentId="d1" />
      </BookProvider>,
    );
    const checkbox = screen.getByRole('checkbox', { name: '페이지 번호에 접두사 포함' });
    expect(checkbox.getAttribute('aria-checked')).toBe('true');
    fireEvent.change(screen.getByLabelText('페이지 번호 접두사'), { target: { value: 'A-' } });
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => {
      const saved = (adapter.saveBook as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as BookData;
      expect(saved.documents[0]?.numbering).toEqual({
        pageNumberPrefix: 'A-',
        includePrefixInPageNumbers: false,
      });
    });
  });
});

const makeSyncDocs = (): {
  sourceDoc: DocumentData;
  targetDoc: DocumentData;
  loadDocument: ReturnType<typeof vi.fn>;
} => {
  const sourceDoc: DocumentData = {
    id: 'd1',
    width: 100,
    height: 100,
    columns: 1,
    gap: 0,
    paragraphStyle: {},
    textStyle: {},
    styles: [{ name: '본문', textStyle: { fontSize: 4 }, paragraphStyle: {} }],
  };
  const targetDoc: DocumentData = {
    id: 'd2',
    width: 100,
    height: 100,
    columns: 1,
    gap: 0,
    paragraphStyle: {},
    textStyle: {},
    styles: [{ name: '본문', textStyle: { fontSize: 3 }, paragraphStyle: {} }],
  };
  const loadDocument = vi.fn(async (id: string) => (id === 'd1' ? sourceDoc : targetDoc));
  return { sourceDoc, targetDoc, loadDocument };
};

describe('BookSyncDialog', () => {
  it('runs synchronizeBook and saves changed documents while showing the report', async () => {
    const book = makeBook();
    const sourceDoc: DocumentData = {
      id: 'd1',
      width: 100,
      height: 100,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
      styles: [{ name: '본문', textStyle: { fontSize: 4 }, paragraphStyle: {} }],
    };
    const targetDoc: DocumentData = {
      id: 'd2',
      width: 100,
      height: 100,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
      styles: [{ name: '본문', textStyle: { fontSize: 3 }, paragraphStyle: {} }],
    };
    const loadDocument = vi.fn(async (id: string) => (id === 'd1' ? sourceDoc : targetDoc));
    const adapter = makeAdapter(book, loadDocument);
    render(
      <BookProvider adapter={adapter}>
        <BookSyncDialog open onOpenChange={vi.fn()} />
      </BookProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '동기화 실행' }));
    await waitFor(() => {
      expect(adapter.saveDocument).toHaveBeenCalledWith(
        'd2',
        expect.objectContaining({ id: 'd2' }),
      );
    });
    await waitFor(() => {
      expect(document.body.textContent).toContain('갱신 1');
    });
    expect(loadDocument).toHaveBeenCalledWith('d1');
    expect(loadDocument).toHaveBeenCalledWith('d2');
  });

  it('persists effective syncOptions to Book.syncOptions before synchronizing', async () => {
    const book = makeBook();
    const { loadDocument } = makeSyncDocs();
    const adapter = makeAdapter(book, loadDocument);
    render(
      <BookProvider adapter={adapter}>
        <BookSyncDialog open onOpenChange={vi.fn()} />
      </BookProvider>,
    );
    fireEvent.click(screen.getByRole('checkbox', { name: '색상' }));
    fireEvent.click(screen.getByRole('button', { name: '동기화 실행' }));
    await waitFor(() => {
      expect(adapter.saveBook).toHaveBeenCalledWith(
        expect.objectContaining({
          syncOptions: {
            paragraphStyles: true,
            characterStyles: true,
            colors: false,
            masters: true,
            tocStyles: true,
            crossReferenceFormats: true,
            lists: true,
            footnoteOptions: false,
            endnoteOptions: false,
          },
        }),
      );
    });
    await waitFor(() => {
      expect(adapter.saveDocument).toHaveBeenCalledWith(
        'd2',
        expect.objectContaining({ id: 'd2' }),
      );
    });
  });

  it('does not call saveBook when book.syncOptions already equals current options', async () => {
    const book: BookData = {
      ...makeBook(),
      syncOptions: {
        paragraphStyles: true,
        characterStyles: true,
        colors: true,
        masters: true,
        tocStyles: true,
        crossReferenceFormats: true,
        lists: true,
        footnoteOptions: false,
        endnoteOptions: false,
      },
    };
    const { loadDocument } = makeSyncDocs();
    const adapter = makeAdapter(book, loadDocument);
    render(
      <BookProvider adapter={adapter}>
        <BookSyncDialog open onOpenChange={vi.fn()} />
      </BookProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '동기화 실행' }));
    await waitFor(() => {
      expect(adapter.saveDocument).toHaveBeenCalled();
    });
    expect(adapter.saveBook).not.toHaveBeenCalled();
  });

  it('shows an error and does not synchronize or save documents when saveBook fails', async () => {
    const book = makeBook();
    const { loadDocument } = makeSyncDocs();
    const adapter = makeAdapter(book, loadDocument);
    (adapter.saveBook as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error('정책 저장 실패'),
    );
    render(
      <BookProvider adapter={adapter}>
        <BookSyncDialog open onOpenChange={vi.fn()} />
      </BookProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '동기화 실행' }));
    await waitFor(() => {
      expect(screen.getByText('정책 저장 실패')).toBeTruthy();
    });
    expect(adapter.saveDocument).not.toHaveBeenCalled();
    expect(loadDocument).not.toHaveBeenCalled();
  });

  it('restores checked state from book.syncOptions when reopened', async () => {
    const book: BookData = {
      ...makeBook(),
      syncOptions: { colors: false, footnoteOptions: true },
    };
    const adapter = makeAdapter(book);
    const renderDialog = (open: boolean): React.ReactElement => (
      <BookProvider adapter={adapter}>
        <BookSyncDialog open={open} onOpenChange={vi.fn()} />
      </BookProvider>
    );
    const { rerender } = render(renderDialog(true));
    const colors = (): HTMLElement => screen.getByRole('checkbox', { name: '색상' });
    const footnote = (): HTMLElement => screen.getByRole('checkbox', { name: '각주 옵션' });
    expect(colors().getAttribute('aria-checked')).toBe('false');
    expect(footnote().getAttribute('aria-checked')).toBe('true');

    fireEvent.click(colors());
    expect(colors().getAttribute('aria-checked')).toBe('true');
    rerender(renderDialog(false));
    rerender(renderDialog(true));
    await waitFor(() => {
      expect(colors().getAttribute('aria-checked')).toBe('false');
      expect(footnote().getAttribute('aria-checked')).toBe('true');
    });
  });

  it('falls back to the first document when styleSourceDocumentId is not in the book', async () => {
    const book: BookData = {
      ...makeBook(),
      styleSourceDocumentId: 'removed-doc-id',
    };
    const { loadDocument } = makeSyncDocs();
    const adapter = makeAdapter(book, loadDocument);
    render(
      <BookProvider adapter={adapter}>
        <BookSyncDialog open onOpenChange={vi.fn()} />
      </BookProvider>,
    );

    expect(screen.queryByRole('checkbox', { name: 'D1' })).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'D2' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '동기화 실행' }));
    await waitFor(() => {
      expect(screen.queryByText('스타일 소스 문서를 불러올 수 없습니다.')).toBeNull();
      expect(adapter.saveDocument).toHaveBeenCalledTimes(1);
    });
    expect(vi.mocked(adapter.saveDocument).mock.calls[0]?.[0]).toBe('d2');
  });
});
