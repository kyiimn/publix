import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@publix/core';
import type { DocumentResponse, EditionResponse } from '@publix/dtp-dto';
import { PublisherTodoSection } from './publisher-todo-section';

const mocks = vi.hoisted(() => ({
  fetchApi: vi.fn(),
}));

vi.mock('@publix/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@publix/core')>()),
  fetchApi: (...args: unknown[]) => mocks.fetchApi(...args),
}));

const makeDocument = (uid: string, editionUid: string, title: string): DocumentResponse => ({
  uid,
  companyUid: 'company-1',
  editionUid,
  title,
  storageUid: `storage-${uid}`,
  version: 1,
  isLock: false,
  lockUserUid: null,
  lockExpiresAt: null,
  assignedUserUid: 'user-1',
  createdUserUid: null,
  updatedUserUid: null,
  createdAt: '2026-12-22T00:00:00.000Z',
  updatedAt: '2026-12-22T00:00:00.000Z',
});

const makeEdition = (uid: string, name: string): EditionResponse => ({
  uid,
  companyUid: 'company-1',
  titleUid: 'title-1',
  name,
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
});

afterEach(() => {
  cleanup();
  mocks.fetchApi.mockReset();
});

describe('PublisherTodoSection', () => {
  it('omits the section when there are no assigned documents', async () => {
    mocks.fetchApi.mockResolvedValue({ items: [], total: 0 });
    const { container } = render(<PublisherTodoSection onOpenDocument={vi.fn()} />);
    await waitFor(() => {
      expect(mocks.fetchApi).toHaveBeenCalledWith('/documents?assignedToMe=true&page=1&limit=20');
    });
    await waitFor(() => {
      expect(container.firstChild).toBeNull();
    });
  });

  it('renders assigned document cards and opens the editor on click', async () => {
    const user = userEvent.setup();
    const onOpenDocument = vi.fn();
    mocks.fetchApi.mockImplementation(async (endpoint: string) => {
      if (endpoint === '/documents?assignedToMe=true&page=1&limit=20') {
        return {
          items: [
            makeDocument('doc-1', 'edition-1', '1장 원고'),
            makeDocument('doc-2', 'edition-2', '2장 원고'),
          ],
          total: 2,
        };
      }
      if (endpoint === '/editions/edition-1') return makeEdition('edition-1', '1판 1쇄');
      if (endpoint === '/editions/edition-2') return makeEdition('edition-2', '2판 1쇄');
      return undefined;
    });
    render(<PublisherTodoSection onOpenDocument={onOpenDocument} />);

    expect(await screen.findByRole('heading', { name: '내 할 일' })).toBeTruthy();
    expect(screen.getByText('1장 원고')).toBeTruthy();
    expect(screen.getByText('1판 1쇄')).toBeTruthy();
    expect(screen.getByText('2장 원고')).toBeTruthy();
    expect(screen.getByText('2판 1쇄')).toBeTruthy();

    await user.click(screen.getAllByRole('button', { name: '열기' })[0]!);
    expect(onOpenDocument).toHaveBeenCalledWith('doc-1');
  });

  it('renders an inline error banner when loading fails', async () => {
    mocks.fetchApi.mockRejectedValue(new ApiError(403, 'forbidden'));
    render(<PublisherTodoSection onOpenDocument={vi.fn()} />);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('내 할 일을 불러올 수 없습니다. HTTP 403');
  });
});
