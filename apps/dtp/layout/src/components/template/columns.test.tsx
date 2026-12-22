import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocumentTemplateResponse } from '@publix/dtp-dto';
import { DataTable } from '@publix/ui';
import { createColumns, formatTemplateScope } from './columns';

afterEach(() => {
  cleanup();
});

const makeTemplate = (overrides: Partial<DocumentTemplateResponse> = {}): DocumentTemplateResponse => ({
  uid: 'template-1',
  companyUid: 'company-1',
  titleUid: null,
  name: 'A4 본문 기본',
  description: null,
  sort: 1,
  isUse: true,
  createdAt: '2026-12-22T00:00:00.000Z',
  updatedAt: '2026-12-22T00:00:00.000Z',
  ...overrides,
});

describe('formatTemplateScope', () => {
  it('returns 업체 공용 for null and 출판물: <name> for a title', () => {
    const lookups = { titleLabel: (uid: string) => (uid === 'title-1' ? '출판물 A' : undefined) };
    expect(formatTemplateScope(null, lookups)).toBe('업체 공용');
    expect(formatTemplateScope('title-1', lookups)).toBe('출판물: 출판물 A');
  });

  it('falls back to the raw uid when the title name is unknown', () => {
    expect(formatTemplateScope('title-9', { titleLabel: () => undefined })).toBe(
      '출판물: title-9',
    );
  });
});

describe('createColumns', () => {
  it('renders 사용/미사용 and the em dash description fallback', () => {
    const columns = createColumns(
      { titleLabel: () => undefined },
      { onAuthor: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn() },
    );
    render(
      <DataTable
        columns={columns}
        data={[
          makeTemplate({ uid: 't-used', name: '사용 템플릿', isUse: true, description: null }),
          makeTemplate({
            uid: 't-unused',
            name: '미사용 템플릿',
            isUse: false,
            description: '설명 있음',
          }),
        ]}
        hidePagination
      />,
    );

    const usedRow = screen.getByText('사용 템플릿').closest('tr');
    const unusedRow = screen.getByText('미사용 템플릿').closest('tr');
    expect(usedRow).not.toBeNull();
    expect(unusedRow).not.toBeNull();
    if (usedRow === null || unusedRow === null) return;
    expect(within(usedRow).getByText('사용')).toBeTruthy();
    expect(within(usedRow).getByText('—')).toBeTruthy();
    expect(within(unusedRow).getByText('미사용')).toBeTruthy();
    expect(within(unusedRow).getByText('설명 있음')).toBeTruthy();
  });

  it('invokes each row action handler with the row template', async () => {
    const user = userEvent.setup();
    const template = makeTemplate();
    const onAuthor = vi.fn();
    const onEdit = vi.fn();
    const onDelete = vi.fn();
    const columns = createColumns(
      { titleLabel: () => undefined },
      { onAuthor, onEdit, onDelete },
    );
    render(<DataTable columns={columns} data={[template]} hidePagination />);

    await user.click(screen.getByRole('button', { name: '작성' }));
    await user.click(screen.getByRole('button', { name: '정보 수정' }));
    await user.click(screen.getByRole('button', { name: '삭제' }));

    expect(onAuthor).toHaveBeenCalledWith(template);
    expect(onEdit).toHaveBeenCalledWith(template);
    expect(onDelete).toHaveBeenCalledWith(template);
  });
});
