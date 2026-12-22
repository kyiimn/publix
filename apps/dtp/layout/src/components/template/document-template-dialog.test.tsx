import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@publix/core';
import type { DocumentTemplateResponse } from '@publix/dtp-dto';
import { toast } from '@publix/ui';
import {
  DocumentTemplateDeleteDialog,
  DocumentTemplateMetadataDialog,
} from './document-template-dialog';

const mocks = vi.hoisted(() => ({
  fetchApi: vi.fn(),
}));

vi.mock('@publix/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@publix/core')>()),
  fetchApi: (...args: unknown[]) => mocks.fetchApi(...args),
}));

const baseTemplate = (overrides: Partial<DocumentTemplateResponse> = {}): DocumentTemplateResponse => ({
  uid: 'template-1',
  companyUid: 'company-1',
  titleUid: null,
  name: '기존 이름',
  description: '기존 설명',
  sort: 2,
  isUse: true,
  createdAt: '2026-12-22T00:00:00.000Z',
  updatedAt: '2026-12-22T00:00:00.000Z',
  ...overrides,
});

beforeEach(() => {
  mocks.fetchApi.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('DocumentTemplateMetadataDialog', () => {
  it('fills initial values and submits the PATCH payload', async () => {
    const user = userEvent.setup();
    const updated = baseTemplate({ name: '새 이름', description: null, sort: 5, isUse: false });
    mocks.fetchApi.mockResolvedValueOnce(updated);
    const onSaved = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <DocumentTemplateMetadataDialog
        open
        onOpenChange={onOpenChange}
        template={baseTemplate()}
        onSaved={onSaved}
      />,
    );

    expect((screen.getByLabelText('템플릿 이름') as HTMLInputElement).value).toBe('기존 이름');
    expect((screen.getByLabelText('설명') as HTMLTextAreaElement).value).toBe('기존 설명');
    expect((screen.getByLabelText('정렬') as HTMLInputElement).value).toBe('2');
    expect(screen.getByText('업체 공용')).toBeTruthy();

    const nameInput = screen.getByLabelText('템플릿 이름');
    await user.clear(nameInput);
    await user.type(nameInput, '새 이름');
    const descriptionInput = screen.getByLabelText('설명');
    await user.clear(descriptionInput);
    const sortInput = screen.getByLabelText('정렬');
    await user.clear(sortInput);
    await user.type(sortInput, '5');
    await user.tab();
    await user.click(screen.getByRole('combobox', { name: '사용 여부' }));
    await user.click(await screen.findByRole('option', { name: '미사용' }));
    await user.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => {
      expect(mocks.fetchApi).toHaveBeenCalledWith('/document-templates/template-1', {
        method: 'PATCH',
        body: JSON.stringify({
          name: '새 이름',
          description: null,
          sort: 5,
          isUse: false,
        }),
      });
    });
    expect(onSaved).toHaveBeenCalledWith(updated);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('shows inline errors for an empty name or non-integer sort without calling the API', async () => {
    const user = userEvent.setup();
    render(
      <DocumentTemplateMetadataDialog
        open
        onOpenChange={vi.fn()}
        template={baseTemplate()}
        onSaved={vi.fn()}
      />,
    );

    await user.clear(screen.getByLabelText('템플릿 이름'));
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(await screen.findByText('템플릿 이름을 입력하세요.')).toBeTruthy();
    expect(mocks.fetchApi).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText('템플릿 이름'), '유효한 이름');
    const sortInput = screen.getByLabelText('정렬');
    await user.clear(sortInput);
    await user.type(sortInput, '1.5');
    await user.tab();
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(await screen.findByText('정렬은 정수여야 합니다.')).toBeTruthy();
    expect(mocks.fetchApi).not.toHaveBeenCalled();
  });

  it('deletes the template from the footer delete button after confirmation', async () => {
    mocks.fetchApi.mockResolvedValueOnce(undefined);
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    const onDeleted = vi.fn();
    render(
      <DocumentTemplateMetadataDialog
        open
        onOpenChange={onOpenChange}
        template={baseTemplate()}
        onSaved={vi.fn()}
        onDeleted={onDeleted}
      />,
    );

    await user.click(screen.getByRole('button', { name: '삭제' }));
    const confirmTitle = await screen.findByText('문서 템플릿 삭제');
    const confirmDialog = confirmTitle.closest('[role="alertdialog"]');
    expect(confirmDialog).not.toBeNull();
    if (!(confirmDialog instanceof HTMLElement)) return;
    await user.click(within(confirmDialog).getByRole('button', { name: '삭제' }));

    await waitFor(() => {
      expect(mocks.fetchApi).toHaveBeenCalledWith('/document-templates/template-1', {
        method: 'DELETE',
      });
    });
    expect(onDeleted).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('shows 422 field error messages', async () => {
    mocks.fetchApi.mockRejectedValueOnce(
      new ApiError(422, 'validation', { name: ['이름이 중복됩니다'] }, 'VALIDATION_ERROR'),
    );
    const user = userEvent.setup();
    const toastSpy = vi.spyOn(toast, 'add');
    render(
      <DocumentTemplateMetadataDialog
        open
        onOpenChange={vi.fn()}
        template={baseTemplate()}
        onSaved={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => {
      expect(toastSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'error',
          description: expect.stringContaining('이름이 중복됩니다'),
        }),
      );
    });
  });
});

describe('DocumentTemplateDeleteDialog', () => {
  it('deletes the template and calls onDeleted on success', async () => {
    mocks.fetchApi.mockResolvedValueOnce(undefined);
    const user = userEvent.setup();
    const onDeleted = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <DocumentTemplateDeleteDialog
        open
        onOpenChange={onOpenChange}
        template={baseTemplate()}
        onDeleted={onDeleted}
      />,
    );

    await user.click(screen.getByRole('button', { name: '삭제' }));
    await waitFor(() => {
      expect(mocks.fetchApi).toHaveBeenCalledWith('/document-templates/template-1', {
        method: 'DELETE',
      });
    });
    expect(onDeleted).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('shows the TEMPLATE_IN_USE message and keeps the dialog open', async () => {
    mocks.fetchApi.mockRejectedValueOnce(
      new ApiError(409, 'in use', {}, 'TEMPLATE_IN_USE'),
    );
    const user = userEvent.setup();
    const toastSpy = vi.spyOn(toast, 'add');
    const onDeleted = vi.fn();
    render(
      <DocumentTemplateDeleteDialog
        open
        onOpenChange={vi.fn()}
        template={baseTemplate()}
        onDeleted={onDeleted}
      />,
    );

    await user.click(screen.getByRole('button', { name: '삭제' }));
    await waitFor(() => {
      expect(toastSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'error',
          description: '북 구성 템플릿에서 사용 중이므로 삭제할 수 없습니다.',
        }),
      );
    });
    expect(onDeleted).not.toHaveBeenCalled();
  });
});
