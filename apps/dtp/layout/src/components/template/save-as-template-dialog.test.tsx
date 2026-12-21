import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, fetchApi } from '@publix/core';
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
    expect(await screen.findByRole('status')).toBeTruthy();
  });

  it('shows an inline error when the server rejects', async () => {
    vi.mocked(fetchApi).mockRejectedValueOnce(
      new ApiError(403, 'Role denied', {}, 'ROLE_DENIED'),
    );
    const user = userEvent.setup();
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

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('권한');
  });
});
