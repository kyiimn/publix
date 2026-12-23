import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  DocumentTemplateResponse,
  EditionResponse,
} from '@publix/dtp-dto';
import { DocumentDialog } from './document-dialog';

afterEach(() => {
  cleanup();
});

const edition = {
  uid: '11111111-1111-4111-8111-111111111111',
  companyUid: 'company-1',
  titleUid: 'title-1',
  name: '초판',
  status: 'DRAFT',
  dueDate: null,
  printRun: null,
  outputPresetUid: null,
  editionNo: null,
  printingNo: 1,
  isbn13: null,
  volumeNo: null,
  issueNo: null,
  coverDate: null,
  parentEditionUid: null,
  forkReason: 'NEW',
  trimWidthMm: null,
  trimHeightMm: null,
  bindingType: null,
  paperThicknessMm: null,
  boardThicknessMm: null,
  createdAt: '2026-12-21T00:00:00.000Z',
  updatedAt: '2026-12-21T00:00:00.000Z',
} as EditionResponse;

const template = {
  uid: '22222222-2222-4222-8222-222222222222',
  companyUid: 'company-1',
  titleUid: null,
  name: 'A4 본문',
  description: null,
  sort: 0,
  isUse: true,
  createdAt: '2026-12-21T00:00:00.000Z',
  updatedAt: '2026-12-21T00:00:00.000Z',
} as DocumentTemplateResponse;

describe('DocumentDialog template selection', () => {
  it('fixes the edition select when defaultEditionUid is provided', () => {
    render(
      <DocumentDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        editions={[edition]}
        defaultEditionUid={edition.uid}
        templates={[template]}
        onLoadData={vi.fn()}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );

    const editionTrigger = screen.getByRole('combobox', {
      name: '발행본',
    }) as HTMLButtonElement;
    expect(editionTrigger.disabled).toBe(true);
    expect(editionTrigger.textContent).toContain('초판');
  });

  it('submits the selected documentTemplateUid and shows the spec source label', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(async () => undefined);
    render(
      <DocumentDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        editions={[edition]}
        defaultEditionUid={edition.uid}
        templates={[template]}
        onLoadData={vi.fn()}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );

    await user.click(screen.getByLabelText(/문서 템플릿/));
    await user.click(await screen.findByText('A4 본문'));
    expect(await screen.findByText('규격: 이 템플릿 (A4 본문)')).toBeTruthy();
    await user.type(screen.getByLabelText(/문서명/), '1장');
    await user.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(
        { editionUid: edition.uid, title: '1장', documentTemplateUid: template.uid },
        false,
        undefined,
      );
    });
  });

  it('requires a document template on create instead of falling back to A4', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(async () => undefined);
    render(
      <DocumentDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        editions={[edition]}
        defaultEditionUid={edition.uid}
        templates={[]}
        onLoadData={vi.fn()}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );

    expect(screen.queryByText(/빈 문서 \(A4/)).toBeNull();
    await user.type(screen.getByLabelText(/문서명/), '1장');
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(
      await screen.findByText('문서 템플릿을 선택하거나 새 용지 규격으로 만드세요.'),
    ).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
