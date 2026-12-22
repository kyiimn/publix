import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, fetchApi } from '@publix/core';
import { toast } from '@publix/ui';
import {
  SaveAsTemplateDialog,
  buildSaveAsTemplatePayload,
  stripEditorMetadata,
} from './save-as-template-dialog';

vi.mock('@publix/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@publix/core')>()),
  fetchApi: vi.fn(async () => ({ uid: 'template-1' })),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.mocked(fetchApi).mockReset();
});

describe('save-as-template helpers', () => {
  it('removes _editorMetadata and keeps all other keys', () => {
    const stripped = stripEditorMetadata({
      width: 210,
      height: 297,
      pages: [],
      _editorMetadata: { zoom: 1.2 },
    });
    expect(stripped).toEqual({ width: 210, height: 297, pages: [] });
    expect(stripped).not.toHaveProperty('_editorMetadata');
  });

  it('builds a company-scoped payload without titleUid', () => {
    const payload = buildSaveAsTemplatePayload(
      { name: '  A4 기본 ', description: '', scope: 'company' },
      { width: 210, _editorMetadata: { tab: 'x' } },
      'title-1',
    );
    expect(payload).toEqual({
      name: 'A4 기본',
      titleUid: null,
      data: { width: 210 },
    });
    expect(payload.data).not.toHaveProperty('_editorMetadata');
  });

  it('builds a title-scoped payload including description', () => {
    const payload = buildSaveAsTemplatePayload(
      { name: '전용', description: '설명', scope: 'title' },
      { width: 152 },
      'title-1',
    );
    expect(payload).toEqual({
      name: '전용',
      titleUid: 'title-1',
      description: '설명',
      data: { width: 152 },
    });
  });
});

describe('SaveAsTemplateDialog', () => {
  it('submits the payload with _editorMetadata removed', async () => {
    const user = userEvent.setup();
    const toastSpy = vi.spyOn(toast, 'add');
    render(
      <SaveAsTemplateDialog
        open
        onOpenChange={vi.fn()}
        data={{ width: 210, pages: [], _editorMetadata: { zoom: 1 } }}
        titleUid="title-1"
      />,
    );
    await user.type(screen.getByLabelText('템플릿 이름'), '본문 템플릿');
    await user.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => {
      expect(fetchApi).toHaveBeenCalledWith('/document-templates', {
        method: 'POST',
        body: JSON.stringify({
          name: '본문 템플릿',
          titleUid: null,
          data: { width: 210, pages: [] },
        }),
      });
    });
    await waitFor(() => {
      expect(toastSpy).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'success', description: '템플릿으로 저장되었습니다.' }),
      );
    });
  });

  it('selects a title from titleOptions and sends its uid when scope is title', async () => {
    vi.mocked(fetchApi).mockResolvedValueOnce({ uid: 'template-1' });
    const user = userEvent.setup();
    const titleOptions = [
      { uid: '11111111-1111-4111-8111-111111111111', name: '출판물 A' },
      { uid: '22222222-2222-4222-8222-222222222222', name: '출판물 B' },
    ];
    render(
      <SaveAsTemplateDialog
        open
        onOpenChange={vi.fn()}
        data={{ width: 210 }}
        titleUid=""
        titleOptions={titleOptions}
        defaultScope="title"
        initialName="제목"
      />,
    );
    const titleCombobox = screen.getByRole('combobox', { name: '출판물' });
    expect(titleCombobox.textContent).toContain('출판물 A');
    expect(titleCombobox.textContent).not.toContain(titleOptions[0]!.uid);

    await user.click(titleCombobox);
    await user.click(await screen.findByRole('option', { name: '출판물 B' }));
    expect(screen.getByRole('combobox', { name: '출판물' }).textContent).toContain('출판물 B');

    await user.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => {
      expect(fetchApi).toHaveBeenCalledWith('/document-templates', {
        method: 'POST',
        body: JSON.stringify({
          name: '제목',
          titleUid: '22222222-2222-4222-8222-222222222222',
          data: { width: 210 },
        }),
      });
    });
  });

  it('sends titleUid null for company scope and preselects defaultTitleUid', async () => {
    vi.mocked(fetchApi).mockResolvedValue({ uid: 'template-1' });
    const user = userEvent.setup();
    const titleOptions = [
      { uid: '11111111-1111-4111-8111-111111111111', name: '출판물 A' },
      { uid: '22222222-2222-4222-8222-222222222222', name: '출판물 B' },
    ];
    render(
      <SaveAsTemplateDialog
        open
        onOpenChange={vi.fn()}
        data={{ width: 210 }}
        titleUid=""
        titleOptions={titleOptions}
        defaultTitleUid="22222222-2222-4222-8222-222222222222"
        defaultScope="title"
        initialName="공용 제목"
      />,
    );
    expect(screen.getByRole('combobox', { name: '출판물' }).textContent).toContain('출판물 B');

    await user.click(screen.getByRole('combobox', { name: '사용 범위' }));
    await user.click(await screen.findByRole('option', { name: '업체 공용' }));
    expect(screen.queryByRole('combobox', { name: '출판물' })).toBeNull();
    await user.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => {
      expect(fetchApi).toHaveBeenCalledWith('/document-templates', {
        method: 'POST',
        body: JSON.stringify({
          name: '공용 제목',
          titleUid: null,
          data: { width: 210 },
        }),
      });
    });
  });

  it('renders createdActions with the created template after saving', async () => {
    const created = {
      uid: 'created-template',
      companyUid: 'company-1',
      titleUid: null,
      name: '본문 템플릿',
      description: null,
      sort: 0,
      isUse: true,
      createdAt: '2026-12-22T00:00:00.000Z',
      updatedAt: '2026-12-22T00:00:00.000Z',
    };
    vi.mocked(fetchApi).mockResolvedValueOnce(created);
    const onCreated = vi.fn();
    const onOpenEditor = vi.fn();
    const user = userEvent.setup();
    render(
      <SaveAsTemplateDialog
        open
        onOpenChange={vi.fn()}
        data={{ width: 210 }}
        titleUid="title-1"
        initialName="본문 템플릿"
        onCreated={onCreated}
        createdActions={(template) => (
          <button type="button" onClick={() => onOpenEditor(template)}>
            작성 화면에서 열기
          </button>
        )}
      />,
    );
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(await screen.findByRole('button', { name: '작성 화면에서 열기' })).toBeTruthy();
    expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ uid: 'created-template' }));
    await user.click(screen.getByRole('button', { name: '작성 화면에서 열기' }));
    expect(onOpenEditor).toHaveBeenCalledWith(expect.objectContaining({ uid: 'created-template' }));
  });

  it('shows an error toast when the server rejects', async () => {
    vi.mocked(fetchApi).mockRejectedValueOnce(
      new ApiError(403, 'Role denied', {}, 'ROLE_DENIED'),
    );
    const user = userEvent.setup();
    const toastSpy = vi.spyOn(toast, 'add');
    render(
      <SaveAsTemplateDialog
        open
        onOpenChange={vi.fn()}
        data={{ width: 210 }}
        titleUid="title-1"
      />,
    );
    await user.type(screen.getByLabelText('템플릿 이름'), '권한 없음');
    await user.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => {
      expect(toastSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'error',
          description: expect.stringContaining('권한'),
        }),
      );
    });
  });
});
