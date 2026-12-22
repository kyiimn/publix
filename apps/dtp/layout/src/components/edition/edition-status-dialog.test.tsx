import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EditionResponse, EditionStatus } from '@publix/dtp-dto';
import type { EditionBookSyncDriftSummary } from '@/lib/book';
import { EditionStatusDialog } from './edition-dialog';

if (typeof globalThis.PointerEvent === 'undefined') {
  class MockPointerEvent extends MouseEvent {
    pointerId: number;
    pointerType: string;
    isPrimary: boolean;
    constructor(type: string, params: PointerEventInit = {}) {
      super(type, params);
      this.pointerId = params.pointerId ?? 0;
      this.pointerType = params.pointerType ?? '';
      this.isPrimary = params.isPrimary ?? false;
    }
  }
  Object.defineProperty(globalThis, 'PointerEvent', {
    value: MockPointerEvent,
    configurable: true,
    writable: true,
  });
}

const makeEdition = (status: EditionStatus): EditionResponse => ({
  uid: 'edition-1',
  companyUid: 'company-1',
  titleUid: 'title-1',
  name: '1판',
  status,
  dueDate: null,
  printRun: null,
  outputPresetUid: null,
  editionNo: null,
  printingNo: null,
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
});

const driftSummary: EditionBookSyncDriftSummary = {
  books: [
    {
      bookUid: 'book-1',
      bookName: '본문 북',
      lines: [
        {
          documentId: 'd2',
          documentTitle: '2장',
          added: 1,
          updated: 0,
          categories: ['paragraphStyles'],
          items: [{ category: 'paragraphStyles', kind: 'added', key: '본문' }],
        },
      ],
    },
  ],
  driftedCount: 1,
};

const chooseTarget = async (
  user: ReturnType<typeof userEvent.setup>,
  optionLabel: string,
): Promise<void> => {
  await user.click(screen.getByRole('combobox', { name: '변경할 상태' }));
  await user.click(await screen.findByRole('option', { name: optionLabel }));
};

afterEach(() => {
  cleanup();
});

describe('EditionStatusDialog sync drift warning', () => {
  it('submits immediately when checkSyncDrift is not provided', async () => {
    const user = userEvent.setup();
    const edition = makeEdition('DRAFT');
    const onSubmit = vi.fn(async () => undefined);
    render(
      <EditionStatusDialog
        open
        onOpenChange={vi.fn()}
        edition={edition}
        onSubmit={onSubmit}
      />,
    );

    await chooseTarget(user, '검토 중');
    await user.click(screen.getByRole('button', { name: '변경' }));
    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
      expect(onSubmit).toHaveBeenCalledWith(edition, 'IN_REVIEW');
    });
  });

  it('submits immediately when the check reports no drift', async () => {
    const user = userEvent.setup();
    const edition = makeEdition('DRAFT');
    const onSubmit = vi.fn(async () => undefined);
    const checkSyncDrift = vi.fn(async () => ({ books: [], driftedCount: 0 }));
    render(
      <EditionStatusDialog
        open
        onOpenChange={vi.fn()}
        edition={edition}
        onSubmit={onSubmit}
        checkSyncDrift={checkSyncDrift}
      />,
    );

    await chooseTarget(user, '검토 중');
    await user.click(screen.getByRole('button', { name: '변경' }));
    await waitFor(() => {
      expect(checkSyncDrift).toHaveBeenCalledWith(edition, 'IN_REVIEW');
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
  });

  it('shows a non-blocking warning with book/document lines and submits on confirmation', async () => {
    const user = userEvent.setup();
    const edition = makeEdition('DRAFT');
    const onSubmit = vi.fn(async () => undefined);
    const checkSyncDrift = vi.fn(async () => driftSummary);
    render(
      <EditionStatusDialog
        open
        onOpenChange={vi.fn()}
        edition={edition}
        onSubmit={onSubmit}
        checkSyncDrift={checkSyncDrift}
      />,
    );

    await chooseTarget(user, '검토 중');
    await user.click(screen.getByRole('button', { name: '변경' }));
    await waitFor(() => {
      expect(document.querySelector('[data-edition-sync-drift-warning]')).not.toBeNull();
    });
    const warning = document.querySelector('[data-edition-sync-drift-warning]');
    expect(warning?.textContent).toContain(
      '스타일 동기화가 필요한 문서가 있습니다. 비차단 안내이며, 계속 상태 변경하면 진행합니다.',
    );
    expect(warning?.textContent).toContain('본문 북');
    expect(warning?.textContent).toContain('2장');
    expect(warning?.textContent).toContain('문단 스타일 추가 1');
    expect(onSubmit).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: '계속 상태 변경' }));
    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
      expect(onSubmit).toHaveBeenCalledWith(edition, 'IN_REVIEW');
    });
  });

  it('shows a check failure notice and still allows continuing', async () => {
    const user = userEvent.setup();
    const edition = makeEdition('DRAFT');
    const onSubmit = vi.fn(async () => undefined);
    const checkSyncDrift = vi.fn(async () => {
      throw new Error('boom');
    });
    render(
      <EditionStatusDialog
        open
        onOpenChange={vi.fn()}
        edition={edition}
        onSubmit={onSubmit}
        checkSyncDrift={checkSyncDrift}
      />,
    );

    await chooseTarget(user, '검토 중');
    await user.click(screen.getByRole('button', { name: '변경' }));
    expect(
      await screen.findByText('동기화 상태를 확인할 수 없습니다. 계속 진행할 수 있습니다.'),
    ).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: '계속 상태 변경' }));
    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
  });

  it('skips the check for DRAFT targets and checks APPROVED transitions', async () => {
    const user = userEvent.setup();
    const edition = makeEdition('IN_REVIEW');
    const onSubmit = vi.fn(async () => undefined);
    const checkSyncDrift = vi.fn(async () => null);
    const first = render(
      <EditionStatusDialog
        open
        onOpenChange={vi.fn()}
        edition={edition}
        onSubmit={onSubmit}
        checkSyncDrift={checkSyncDrift}
      />,
    );

    await chooseTarget(user, '초안');
    await user.click(screen.getByRole('button', { name: '변경' }));
    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(edition, 'DRAFT');
    });
    expect(checkSyncDrift).not.toHaveBeenCalled();
    first.unmount();

    onSubmit.mockClear();
    render(
      <EditionStatusDialog
        open
        onOpenChange={vi.fn()}
        edition={edition}
        onSubmit={onSubmit}
        checkSyncDrift={checkSyncDrift}
      />,
    );
    await chooseTarget(user, '승인됨');
    await user.click(screen.getByRole('button', { name: '변경' }));
    await waitFor(() => {
      expect(checkSyncDrift).toHaveBeenCalledWith(edition, 'APPROVED');
      expect(onSubmit).toHaveBeenCalledWith(edition, 'APPROVED');
    });
  });

  it('disables the submit button while the drift check is in flight', async () => {
    const user = userEvent.setup();
    const edition = makeEdition('DRAFT');
    const onSubmit = vi.fn(async () => undefined);
    let resolveCheck: ((value: EditionBookSyncDriftSummary | null) => void) | undefined;
    const checkSyncDrift = vi.fn(
      () =>
        new Promise<EditionBookSyncDriftSummary | null>((resolve) => {
          resolveCheck = resolve;
        }),
    );
    render(
      <EditionStatusDialog
        open
        onOpenChange={vi.fn()}
        edition={edition}
        onSubmit={onSubmit}
        checkSyncDrift={checkSyncDrift}
      />,
    );

    await chooseTarget(user, '검토 중');
    await user.click(screen.getByRole('button', { name: '변경' }));
    await waitFor(() => {
      expect(checkSyncDrift).toHaveBeenCalledTimes(1);
    });
    const pendingButton = screen.getByRole('button', { name: '확인 중...' }) as HTMLButtonElement;
    expect(pendingButton.disabled).toBe(true);
    const selectTrigger = screen.getByRole('combobox', { name: '변경할 상태' }) as HTMLButtonElement;
    expect(selectTrigger.disabled).toBe(true);
    expect(onSubmit).not.toHaveBeenCalled();

    resolveCheck?.(null);
    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
  });

  it('ignores a stale drift check result after the dialog closes', async () => {
    const user = userEvent.setup();
    const edition = makeEdition('DRAFT');
    const onSubmit = vi.fn(async () => undefined);
    let resolveCheck: ((value: EditionBookSyncDriftSummary | null) => void) | undefined;
    const checkSyncDrift = vi.fn(
      () =>
        new Promise<EditionBookSyncDriftSummary | null>((resolve) => {
          resolveCheck = resolve;
        }),
    );
    const view = render(
      <EditionStatusDialog
        open
        onOpenChange={vi.fn()}
        edition={edition}
        onSubmit={onSubmit}
        checkSyncDrift={checkSyncDrift}
      />,
    );

    await chooseTarget(user, '검토 중');
    await user.click(screen.getByRole('button', { name: '변경' }));
    await waitFor(() => {
      expect(checkSyncDrift).toHaveBeenCalledTimes(1);
    });

    view.rerender(
      <EditionStatusDialog
        open={false}
        onOpenChange={vi.fn()}
        edition={edition}
        onSubmit={onSubmit}
        checkSyncDrift={checkSyncDrift}
      />,
    );

    resolveCheck?.(null);
    await Promise.resolve();
    await Promise.resolve();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
