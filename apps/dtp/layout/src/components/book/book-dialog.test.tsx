import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  BookDetailResponse,
  BookSummaryResponse,
  EditionResponse,
} from '@publix/dtp-dto';
import { BookDialog } from './book-dialog';

const edition: EditionResponse = {
  uid: '11111111-1111-4111-8111-111111111111',
  companyUid: 'company-1',
  titleUid: 'title-1',
  name: '1판 1쇄',
  status: 'DRAFT',
  dueDate: null,
  printRun: null,
  outputPresetUid: null,
  editionNo: 1,
  printingNo: 1,
  isbn13: null,
  volumeNo: null,
  issueNo: null,
  coverDate: null,
  parentEditionUid: null,
  forkReason: null,
  trimWidthMm: null,
  trimHeightMm: null,
  bindingType: null,
  paperThicknessMm: null,
  boardThicknessMm: null,
  createdAt: '2026-12-22T00:00:00.000Z',
  updatedAt: '2026-12-22T00:00:00.000Z',
};

const book: BookSummaryResponse = {
  uid: '22222222-2222-4222-8222-222222222222',
  companyUid: 'company-1',
  editionUid: '11111111-1111-4111-8111-111111111111',
  name: '본문 북',
  description: '설명',
  version: 3,
  styleSourceDocUid: null,
  sourceCompositionUid: null,
  documentCount: 1,
  createdAt: '2026-12-22T00:00:00.000Z',
  updatedAt: '2026-12-22T00:00:00.000Z',
};

const bookDetail: BookDetailResponse = {
  uid: '22222222-2222-4222-8222-222222222222',
  companyUid: 'company-1',
  editionUid: '11111111-1111-4111-8111-111111111111',
  name: '본문 북',
  description: '설명',
  version: 4,
  styleSourceDocUid: null,
  sourceCompositionUid: null,
  numberingOptions: null,
  syncOptions: null,
  documents: [],
  createdAt: '2026-12-22T00:00:00.000Z',
  updatedAt: '2026-12-22T00:00:00.000Z',
};

afterEach(() => {
  cleanup();
});

describe('BookDialog', () => {
  it('fixes the edition select to defaultEditionUid in create mode and passes null version', async () => {
    const onSubmit = vi.fn(async () => undefined);
    render(
      <BookDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        editions={[edition]}
        defaultEditionUid="11111111-1111-4111-8111-111111111111"
        onLoadData={vi.fn()}
        onSubmit={onSubmit}
        onDelete={vi.fn()}
      />,
    );

    const editionTrigger = screen.getByRole('combobox', {
      name: /발행본/,
    }) as HTMLButtonElement;
    expect(editionTrigger.disabled).toBe(true);
    expect(editionTrigger.textContent).toContain('1판 1쇄');
    fireEvent.change(screen.getByLabelText(/북 이름/), { target: { value: '새 북' } });
    fireEvent.submit(document.getElementById('book-form')!);

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(
        { editionUid: '11111111-1111-4111-8111-111111111111', name: '새 북', description: '' },
        false,
        undefined,
        null,
      );
    });
  });

  it('loads detail and passes the loaded version in edit mode', async () => {
    const onLoadData = vi.fn(async () => bookDetail);
    const onSubmit = vi.fn(async () => undefined);
    render(
      <BookDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        book={book}
        editions={[edition]}
        onLoadData={onLoadData}
        onSubmit={onSubmit}
        onDelete={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(onLoadData).toHaveBeenCalledWith('22222222-2222-4222-8222-222222222222');
    });
    await screen.findByDisplayValue('본문 북');
    fireEvent.change(screen.getByLabelText(/북 이름/), { target: { value: '수정 북' } });
    fireEvent.submit(document.getElementById('book-form')!);

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(
        { editionUid: '11111111-1111-4111-8111-111111111111', name: '수정 북', description: '설명' },
        true,
        '22222222-2222-4222-8222-222222222222',
        4,
      );
    });
  });
});
