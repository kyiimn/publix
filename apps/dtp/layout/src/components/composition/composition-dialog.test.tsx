import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchApi } from '@publix/core';
import type { EditionCompositionResponse } from '@publix/dtp-dto';
import {
  CompositionDialog,
  buildCompositionCreatePayload,
  validateCompositionForm,
  type CompositionForm,
} from './composition-dialog';
import {
  addCompositionItem,
  duplicateCompositionItem,
  moveCompositionItem,
  removeCompositionItem,
  type CompositionItemForm,
} from './composition-item-list-editor';

vi.mock('@publix/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@publix/core')>()),
  fetchApi: vi.fn(async (path: string) => {
    if (path.startsWith('/titles')) return { items: [] };
    if (path.startsWith('/users')) return { items: [{ uid: 'user-1', name: '편집자' }] };
    if (path.startsWith('/document-templates')) {
      return { items: [{ uid: 'tpl-1', name: 'A4 본문' }] };
    }
    return undefined;
  }),
}));

const item = (key: string, name: string): CompositionItemForm => ({
  key,
  documentTemplateUid: `tpl-${key}`,
  documentName: name,
  assigneeUserUid: '',
});

const form = (items: CompositionItemForm[]): CompositionForm => ({
  name: '기본 구성',
  description: '',
  scope: 'company',
  titleUid: '',
  items,
});

afterEach(() => {
  cleanup();
  vi.mocked(fetchApi).mockClear();
});

describe('composition item helpers', () => {
  it('adds, removes, moves, and duplicates items', () => {
    const added = addCompositionItem([]);
    expect(added).toHaveLength(1);
    expect(added[0]!.documentTemplateUid).toBe('');

    const items = [item('a', '1장'), item('b', '2장')];
    expect(removeCompositionItem(items, 'a').map((row) => row.key)).toEqual(['b']);
    expect(moveCompositionItem(items, 'a', 1).map((row) => row.key)).toEqual(['b', 'a']);
    expect(moveCompositionItem(items, 'a', -1).map((row) => row.key)).toEqual(['a', 'b']);
    const duplicated = duplicateCompositionItem(items, 'a');
    expect(duplicated).toHaveLength(3);
    expect(duplicated[1]!.documentName).toBe('1장 (복제)');
  });

  it('builds the create payload and validates required fields', () => {
    const payload = buildCompositionCreatePayload(form([item('a', '1장')]));
    expect(payload).toEqual({
      name: '기본 구성',
      titleUid: null,
      items: [{ documentTemplateUid: 'tpl-a', documentName: '1장' }],
    });

    expect(validateCompositionForm(form([]))).toContain('하나 이상');
    expect(validateCompositionForm({ ...form([item('a', ' ')]), name: 'x' })).toContain(
      '문서명',
    );
    expect(validateCompositionForm({ ...form([item('a', '1장')]), scope: 'title' })).toContain(
      '출판물',
    );
  });
});

describe('CompositionDialog', () => {
  const composition: EditionCompositionResponse = {
    uid: 'composition-1',
    companyUid: 'company-1',
    titleUid: null,
    name: '기존 구성',
    description: null,
    sort: 0,
    isUse: true,
    items: [
      {
        uid: 'item-1',
        compositionUid: 'composition-1',
        documentTemplateUid: 'tpl-1',
        documentName: '1장',
        assigneeUserUid: null,
        sortOrder: 0,
      },
    ],
    createdAt: '2026-12-21T00:00:00.000Z',
    updatedAt: '2026-12-21T00:00:00.000Z',
  };

  it('renders items and supports add/remove', async () => {
    const user = userEvent.setup();
    render(
      <CompositionDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        composition={composition}
      />,
    );
    expect(await screen.findByLabelText('1번 문서명')).toHaveProperty('value', '1장');
    await user.click(screen.getByRole('button', { name: '항목 추가' }));
    expect(screen.getByLabelText('2번 문서명')).toBeTruthy();
    await user.click(screen.getAllByRole('button', { name: '삭제' })[1]!);
    expect(screen.queryByLabelText('2번 문서명')).toBeNull();
  });

  it('submits PATCH metadata and PUT items when editing', async () => {
    const user = userEvent.setup();
    render(
      <CompositionDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        composition={composition}
      />,
    );
    const nameInput = screen.getByLabelText('구성 템플릿 이름');
    await user.clear(nameInput);
    await user.type(nameInput, '수정된 구성');
    await user.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => {
      expect(fetchApi).toHaveBeenCalledWith('/edition-compositions/composition-1', {
        method: 'PATCH',
        body: JSON.stringify({ name: '수정된 구성', description: null }),
      });
      expect(fetchApi).toHaveBeenCalledWith('/edition-compositions/composition-1/items', {
        method: 'PUT',
        body: JSON.stringify({
          items: [{ documentTemplateUid: 'tpl-1', documentName: '1장' }],
        }),
      });
    });
  });
});
