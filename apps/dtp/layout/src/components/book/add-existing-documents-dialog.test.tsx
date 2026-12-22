import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocumentResponse } from '@publix/dtp-dto';
import { AddExistingDocumentsDialog } from './add-existing-documents-dialog';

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

const makeDocument = (uid: string, title: string): DocumentResponse => ({
  uid,
  companyUid: 'company-1',
  editionUid: 'edition-1',
  title,
  storageUid: `storage-${uid}`,
  version: 1,
  isLock: false,
  lockUserUid: null,
  lockExpiresAt: null,
  assignedUserUid: null,
  createdUserUid: null,
  updatedUserUid: null,
  createdAt: '2026-12-22T00:00:00.000Z',
  updatedAt: '2026-12-22T00:00:00.000Z',
});

const documents = [
  makeDocument('doc-1', '1장'),
  makeDocument('doc-2', '2장'),
  makeDocument('doc-3', '3장'),
];

afterEach(() => {
  cleanup();
});

describe('AddExistingDocumentsDialog', () => {
  it('excludes existing book documents from candidates', () => {
    render(
      <AddExistingDocumentsDialog
        open
        onOpenChange={vi.fn()}
        editionDocuments={documents}
        existingDocUids={new Set(['doc-1'])}
        onSubmit={vi.fn(async () => undefined)}
      />,
    );

    expect(screen.queryByText('1장')).toBeNull();
    expect(screen.getByText('2장')).toBeTruthy();
    expect(screen.getByText('3장')).toBeTruthy();
  });

  it('submits selected UIDs in candidate order', async () => {
    const onSubmit = vi.fn(async () => undefined);
    const onOpenChange = vi.fn();
    render(
      <AddExistingDocumentsDialog
        open
        onOpenChange={onOpenChange}
        editionDocuments={documents}
        existingDocUids={new Set(['doc-1'])}
        onSubmit={onSubmit}
      />,
    );

    fireEvent.click(screen.getByRole('checkbox', { name: '3장' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '2장' }));
    fireEvent.click(screen.getByRole('button', { name: '추가' }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(['doc-2', 'doc-3']);
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('shows loading state and disables submit while book detail is loading', () => {
    render(
      <AddExistingDocumentsDialog
        open
        onOpenChange={vi.fn()}
        editionDocuments={documents}
        existingDocUids={new Set()}
        loading
        onSubmit={vi.fn(async () => undefined)}
      />,
    );

    expect(screen.getByText('북 정보를 불러오는 중…')).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: '1장' })).toBeNull();
    expect((screen.getByRole('button', { name: '추가' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
