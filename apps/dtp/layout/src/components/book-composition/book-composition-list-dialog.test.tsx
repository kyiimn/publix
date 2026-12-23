import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BookCompositionResponse } from '@publix/dtp-dto';
import { BookCompositionListDialog } from './book-composition-list-dialog';

const mocks = vi.hoisted(() => ({
  fetchApi: vi.fn(),
}));

vi.mock('@publix/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@publix/core')>()),
  fetchApi: (...args: unknown[]) => mocks.fetchApi(...args),
}));

const composition: BookCompositionResponse = {
  uid: 'composition-1',
  companyUid: 'company-1',
  titleUid: null,
  name: '기본 북 구성',
  description: null,
  numberingOptions: null,
  sort: 0,
  isUse: true,
  items: [],
  createdAt: '2026-12-22T00:00:00.000Z',
  updatedAt: '2026-12-22T00:00:00.000Z',
};

beforeEach(() => {
  mocks.fetchApi.mockReset();
  mocks.fetchApi.mockImplementation(async (endpoint: string) => {
    if (endpoint.startsWith('/book-compositions')) {
      return { items: [composition], total: 1, page: 1, limit: 20 };
    }
    if (endpoint.startsWith('/titles')) return { items: [], total: 0 };
    return undefined;
  });
});

afterEach(() => {
  cleanup();
});

describe('BookCompositionListDialog', () => {
  it('loads and renders book composition templates when open', async () => {
    render(<BookCompositionListDialog open onOpenChange={vi.fn()} />);

    expect(await screen.findByRole('heading', { name: '북 구성 템플릿' })).toBeTruthy();
    expect(await screen.findByText('기본 북 구성')).toBeTruthy();
    await waitFor(() => {
      expect(mocks.fetchApi).toHaveBeenCalledWith(expect.stringContaining('/book-compositions?'));
    });
    expect(mocks.fetchApi).toHaveBeenCalledWith('/titles?mine=true');
  });

  it('opens the create dialog and closes via the footer button', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(<BookCompositionListDialog open onOpenChange={onOpenChange} />);

    await screen.findByText('기본 북 구성');
    await user.click(screen.getByRole('button', { name: '북 구성 템플릿 추가' }));
    expect(
      await screen.findByRole('heading', { name: '북 구성 템플릿 추가' }),
    ).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '취소' }));
    await user.click(screen.getByRole('button', { name: '닫기' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
