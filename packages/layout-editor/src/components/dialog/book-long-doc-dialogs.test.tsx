import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BookData, DocumentData, EditManager, TocStyleDefinition } from 'layout-element/react';
import { EditManagerProvider } from '../../contexts';
import { BookProvider, type BookHostAdapter } from '../../contexts/book-context';
import { TocDialog } from './toc-dialog';
import { IndexGenerateDialog } from './index-generate-dialog';
import { CrossRefInsertDialog } from './cross-ref-insert-dialog';

afterEach(() => {
  cleanup();
});

const tocStyle = (): TocStyleDefinition => ({
  id: 'toc-1',
  name: '목차',
  title: '목차',
  entries: [{ sourceStyleName: 'H1', level: 1 }],
});

const makeDoc = (): DocumentData => ({
  id: 'd1',
  width: 100,
  height: 150,
  columns: 1,
  gap: 0,
  paragraphStyle: {},
  textStyle: {},
  styles: [{ name: 'H1', type: 'paragraph' }],
  tocStyles: [tocStyle()],
  textAnchors: [{ id: 'a1', name: '앵커' }],
  pages: [],
});

const makeTargetDoc = (): DocumentData => ({
  id: 'd2',
  width: 100,
  height: 150,
  columns: 1,
  gap: 0,
  paragraphStyle: {},
  textStyle: {},
  stories: [
    {
      id: 's2',
      role: 'body',
      textFrameIds: ['tf2'],
      content: '타깃 문단',
      paragraphs: [{}],
    },
  ],
  pages: [
    {
      id: 'p2',
      width: 100,
      height: 150,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
      children: [
        {
          id: 'f2',
          type: 'frame',
          position: 'absolute',
          left: 10,
          top: 10,
          width: 80,
          height: 20,
          children: { type: 'text-frame', id: 'tf2', content: '' },
        },
      ],
    },
  ],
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

const makeEditManager = () =>
  ({
    focusedTextFrame: { id: 'tf-cur' },
    focusedNote: null,
    pageEl: null,
    insertCrossReference: vi.fn(),
    upsertTocStyle: vi.fn(),
    saveTocStyleAndGenerateToc: vi.fn(),
    generateIndex: vi.fn(),
  }) as unknown as EditManager;

const makeAdapter = (book: BookData, loadDocument: (id: string) => Promise<DocumentData | null>): BookHostAdapter => ({
  book,
  activeDocumentId: 'd1',
  loadDocument,
  saveDocument: vi.fn(async (_id: string, _data: DocumentData) => undefined),
  saveBook: vi.fn(async (_book: BookData) => undefined),
  openDocument: vi.fn(async (_id: string) => undefined),
});

describe('book scope long-doc dialogs', () => {
  it('keeps book scope controls disabled/hidden when no book is open', () => {
    const doc = makeDoc();
    render(
      <EditManagerProvider editManager={null}>
        <TocDialog open onOpenChange={vi.fn()} pageData={doc} />
      </EditManagerProvider>,
    );
    const checkboxes = screen.getAllByRole('checkbox', { name: '북 문서 포함' });
    expect(checkboxes.length).toBeGreaterThan(0);
    expect(checkboxes.every((el) => el.getAttribute('aria-disabled') === 'true')).toBe(true);
    cleanup();

    render(
      <EditManagerProvider editManager={null}>
        <IndexGenerateDialog open onOpenChange={vi.fn()} pageData={doc} />
      </EditManagerProvider>,
    );
    const indexCheckboxes = screen.getAllByRole('checkbox', { name: '북 문서 포함' });
    expect(indexCheckboxes.length).toBeGreaterThan(0);
    expect(indexCheckboxes.every((el) => el.getAttribute('aria-disabled') === 'true')).toBe(true);
    cleanup();

    render(
      <EditManagerProvider editManager={null}>
        <CrossRefInsertDialog open onOpenChange={vi.fn()} pageData={doc} />
      </EditManagerProvider>,
    );
    expect(screen.queryByRole('combobox', { name: '대상 문서' })).toBeNull();
  });

  it('enables TOC and index book scope when a book is open and calls engine with bookScope', async () => {
    const doc = makeDoc();
    const adapter = makeAdapter(
      makeBook(),
      vi.fn(async (id: string) => (id === 'd2' ? makeTargetDoc() : null)),
    );
    const editManagerForToc = makeEditManager();
    render(
      <EditManagerProvider editManager={editManagerForToc}>
        <BookProvider adapter={adapter}>
          <TocDialog open onOpenChange={vi.fn()} pageData={doc} />
        </BookProvider>
      </EditManagerProvider>,
    );
    const tocCheckbox = screen
      .getAllByRole('checkbox', { name: '북 문서 포함' })
      .find((el) => el.getAttribute('aria-disabled') !== 'true');
    expect(tocCheckbox).toBeTruthy();
    fireEvent.click(tocCheckbox as Element);
    fireEvent.click(screen.getByRole('button', { name: '확인' }));
    await waitFor(() => {
      expect(editManagerForToc.saveTocStyleAndGenerateToc).toHaveBeenCalledWith(
        expect.objectContaining({ includeBookDocuments: true }),
        expect.anything(),
        expect.objectContaining({
          placement: 'auto',
          bookScope: expect.objectContaining({ documentId: 'd1' }),
        }),
      );
    });
    cleanup();

    const editManagerForIndex = makeEditManager();
    render(
      <EditManagerProvider editManager={editManagerForIndex}>
        <BookProvider adapter={adapter}>
          <IndexGenerateDialog open onOpenChange={vi.fn()} pageData={doc} />
        </BookProvider>
      </EditManagerProvider>,
    );
    const indexCheckbox = screen
      .getAllByRole('checkbox', { name: '북 문서 포함' })
      .find((el) => el.getAttribute('aria-disabled') !== 'true');
    expect(indexCheckbox).toBeTruthy();
    fireEvent.click(indexCheckbox as Element);
    fireEvent.click(screen.getByRole('button', { name: '색인 생성' }));
    await waitFor(() => {
      expect(editManagerForIndex.generateIndex).toHaveBeenCalledWith(
        expect.objectContaining({ includeBookDocuments: true }),
        expect.anything(),
        expect.objectContaining({
          placement: 'auto',
          bookScope: expect.objectContaining({ documentId: 'd1' }),
        }),
      );
    });
  });

  it('saves other documents changed by book-scope TOC generation and notifies the book context', async () => {
    const doc = makeDoc();
    const targetDoc = makeTargetDoc();
    const adapter = makeAdapter(
      makeBook(),
      vi.fn(async (id: string) => (id === 'd2' ? targetDoc : null)),
    );
    const onBookChange = vi.fn();
    const changedOther: DocumentData = {
      ...targetDoc,
      tocStyles: [{ id: 'toc-1', name: '목차', title: '목차', entries: [] }],
    };
    const editManager = makeEditManager();
    const saveMock = editManager.saveTocStyleAndGenerateToc as ReturnType<typeof vi.fn>;
    saveMock.mockImplementation(
      (
        _style: unknown,
        _target: unknown,
        options?: {
          bookScope?: {
            documentId: string;
            docsById: Map<string, DocumentData>;
            onOtherDocumentsChanged?: (docs: Map<string, DocumentData>) => void;
          };
        },
      ) => {
        expect(options?.bookScope?.documentId).toBe('d1');
        expect(options?.bookScope?.docsById.get('d1')).toBe(doc);
        expect(options?.bookScope?.docsById.get('d2')?.id).toBe('d2');
        options?.bookScope?.onOtherDocumentsChanged?.(new Map([['d2', changedOther]]));
        return null;
      },
    );
    render(
      <EditManagerProvider editManager={editManager}>
        <BookProvider adapter={adapter} onBookChange={onBookChange}>
          <TocDialog open onOpenChange={vi.fn()} pageData={doc} />
        </BookProvider>
      </EditManagerProvider>,
    );
    const checkbox = screen
      .getAllByRole('checkbox', { name: '북 문서 포함' })
      .find((el) => el.getAttribute('aria-disabled') !== 'true');
    fireEvent.click(checkbox as Element);
    fireEvent.click(screen.getByRole('button', { name: '확인' }));
    await waitFor(() => {
      expect(adapter.saveDocument).toHaveBeenCalledWith('d2', changedOther);
    });
    expect(onBookChange).toHaveBeenCalled();
  });

  it('loads another document and inserts a cross-reference with targetDocumentId', async () => {
    const targetDoc = makeTargetDoc();
    const loadDocument = vi.fn(async (id: string) => (id === 'd2' ? targetDoc : null));
    const adapter = makeAdapter(makeBook(), loadDocument);
    const editManager = makeEditManager();
    render(
      <EditManagerProvider editManager={editManager}>
        <BookProvider adapter={adapter}>
          <CrossRefInsertDialog open onOpenChange={vi.fn()} pageData={makeDoc()} />
        </BookProvider>
      </EditManagerProvider>,
    );

    const targetSelect = screen.getByRole('combobox', { name: '대상 문서' });
    fireEvent.click(targetSelect);
    const option = screen.getByRole('option', { name: 'D2' });
    fireEvent.pointerDown(option);
    fireEvent.click(option);

    await waitFor(() => {
      expect(loadDocument).toHaveBeenCalledWith('d2');
    });
    const insertButton = screen.getByRole('button', { name: '삽입' }) as HTMLButtonElement;
    await waitFor(() => {
      expect(insertButton.disabled).toBe(false);
    });
    fireEvent.click(insertButton);
    expect(editManager.insertCrossReference).toHaveBeenCalledWith(
      expect.objectContaining({
        destinationType: 'paragraph',
        targetDocumentId: 'd2',
        targetStoryId: 's2',
      }),
    );
  });
});
