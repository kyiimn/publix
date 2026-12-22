import * as React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BookSyncDriftItem } from 'layout-element/react';
import type { BookSyncDriftLine } from '../../lib/book-sync-options';
import { BookSyncDriftConfirmDialog } from './book-sync-drift-confirm-dialog';

afterEach(() => {
  cleanup();
});

const items: readonly BookSyncDriftItem[] = [
  { category: 'paragraphStyles', kind: 'updated', key: '본문' },
  { category: 'colors', kind: 'added', key: 'Red' },
];

const lines: readonly BookSyncDriftLine[] = [
  {
    documentId: 'd2',
    documentTitle: '2장',
    added: 1,
    updated: 1,
    categories: ['paragraphStyles', 'colors'],
    items,
  },
];

describe('BookSyncDriftConfirmDialog', () => {
  it('renders drift lines with document title and formatted items', () => {
    render(
      <BookSyncDriftConfirmDialog
        open
        onOpenChange={vi.fn()}
        busy={false}
        lines={lines}
        canSync
        onSyncAndProceed={vi.fn()}
        onProceed={vi.fn()}
      />,
    );
    expect(screen.getByText('스타일 동기화 필요')).toBeTruthy();
    expect(
      screen.getByText('출력 전에 스타일 소스와 동기화되지 않은 문서가 있습니다.'),
    ).toBeTruthy();
    const line = document.querySelector('[data-book-drift-line="d2"]');
    expect(line?.getAttribute('data-document-id')).toBe('d2');
    expect(line?.textContent).toBe('2장: 문단 스타일 갱신 1 · 색상 추가 1');
  });

  it('shows all three actions when canSync is true and calls each callback', () => {
    const onOpenChange = vi.fn();
    const onSyncAndProceed = vi.fn();
    const onProceed = vi.fn();
    render(
      <BookSyncDriftConfirmDialog
        open
        onOpenChange={onOpenChange}
        busy={false}
        lines={lines}
        canSync
        onSyncAndProceed={onSyncAndProceed}
        onProceed={onProceed}
      />,
    );
    expect(screen.getByRole('button', { name: '동기화 후 출력' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '동기화 후 출력' }));
    expect(onSyncAndProceed).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '그대로 출력' }));
    expect(onProceed).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('hides sync action and shows the DRAFT guidance when canSync is false', () => {
    const onProceed = vi.fn();
    render(
      <BookSyncDriftConfirmDialog
        open
        onOpenChange={vi.fn()}
        busy={false}
        lines={lines}
        canSync={false}
        onSyncAndProceed={vi.fn()}
        onProceed={onProceed}
      />,
    );
    expect(screen.queryByRole('button', { name: '동기화 후 출력' })).toBeNull();
    expect(
      screen.getByText(
        '발행 단위가 DRAFT 상태일 때만 동기화할 수 있습니다. DRAFT에서 동기화 후 승인하세요.',
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '그대로 출력' }));
    expect(onProceed).toHaveBeenCalledTimes(1);
  });

  it('disables every action while busy', () => {
    render(
      <BookSyncDriftConfirmDialog
        open
        onOpenChange={vi.fn()}
        busy
        lines={lines}
        canSync
        onSyncAndProceed={vi.fn()}
        onProceed={vi.fn()}
      />,
    );
    const buttons = screen.getAllByRole('button');
    for (const button of buttons) {
      expect((button as HTMLButtonElement).disabled).toBe(true);
    }
  });
});
