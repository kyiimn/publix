import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchApi } from '@publix/core';
import { BookNumberingOptionsSchema, type BookCompositionResponse } from '@publix/dtp-dto';
import {
  BookCompositionDialog,
  buildBookCompositionCreatePayload,
  validateBookCompositionForm,
  validateBookCompositionItems,
  type BookCompositionForm,
} from './book-composition-dialog';
import {
  addBookCompositionItem,
  duplicateBookCompositionItem,
  moveBookCompositionItem,
  removeBookCompositionItem,
  type BookCompositionItemForm,
} from './book-composition-item-list-editor';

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

const item = (key: string, name: string): BookCompositionItemForm => ({
  key,
  documentTemplateUid: `tpl-${key}`,
  documentName: name,
  assigneeUserUid: '',
  isStyleSource: false,
  sourceSlotUid: '',
  expectedPages: '',
});

const form = (items: BookCompositionItemForm[]): BookCompositionForm => ({
  name: '기본 구성',
  description: '',
  scope: 'company',
  titleUid: '',
  numbering: {
    pageOrder: '',
    insertBlankPage: '',
    autoUpdatePageAndSectionNumbers: '',
    pageCountScope: '',
  },
  items,
});

afterEach(() => {
  cleanup();
  vi.mocked(fetchApi).mockClear();
});

describe('composition item helpers', () => {
  it('adds, removes, moves, and duplicates items', () => {
    const added = addBookCompositionItem([]);
    expect(added).toHaveLength(1);
    expect(added[0]!.documentTemplateUid).toBe('');

    const items = [item('a', '1장'), item('b', '2장')];
    expect(removeBookCompositionItem(items, 'a').map((row) => row.key)).toEqual(['b']);
    expect(moveBookCompositionItem(items, 'a', 1).map((row) => row.key)).toEqual(['b', 'a']);
    expect(moveBookCompositionItem(items, 'a', -1).map((row) => row.key)).toEqual(['a', 'b']);
    const duplicated = duplicateBookCompositionItem(items, 'a');
    expect(duplicated).toHaveLength(3);
    expect(duplicated[1]!.documentName).toBe('1장 (복제)');
  });

  it('builds the create payload and validates required fields', () => {
    const payload = buildBookCompositionCreatePayload(form([item('a', '1장')]));
    expect(payload).toEqual({
      name: '기본 구성',
      titleUid: null,
      items: [{ documentTemplateUid: 'tpl-a', documentName: '1장', isStyleSource: true }],
    });

    expect(validateBookCompositionForm(form([]))).toContain('하나 이상');
    expect(validateBookCompositionForm({ ...form([item('a', ' ')]), name: 'x' })).toContain(
      '문서명',
    );
    expect(validateBookCompositionForm({ ...form([item('a', '1장')]), scope: 'title' })).toContain(
      '출판물',
    );
  });

  it('builds numberingOptions only from schema fields and omits it when empty', () => {
    const emptyPayload = buildBookCompositionCreatePayload(form([item('a', '1장')]));
    expect(emptyPayload.numberingOptions).toBeUndefined();

    const payload = buildBookCompositionCreatePayload({
      ...form([item('a', '1장')]),
      numbering: {
        pageOrder: 'continue-on-next-odd',
        insertBlankPage: 'true',
        autoUpdatePageAndSectionNumbers: 'false',
        pageCountScope: 'document',
      },
    });
    expect(payload.numberingOptions).toEqual({
      pageOrder: 'continue-on-next-odd',
      insertBlankPage: true,
      autoUpdatePageAndSectionNumbers: false,
      pageCountScope: 'document',
    });
    const schemaKeys = new Set(Object.keys(BookNumberingOptionsSchema.shape));
    expect(
      Object.keys(payload.numberingOptions ?? {}).every((key) => schemaKeys.has(key)),
    ).toBe(true);
  });
});

describe('BookCompositionDialog', () => {
  const composition: BookCompositionResponse = {
    uid: 'composition-1',
    companyUid: 'company-1',
    titleUid: null,
    name: '기존 구성',
    description: null,
    numberingOptions: null,
    sort: 0,
    isUse: true,
    items: [
      {
        uid: 'item-1',
        compositionUid: 'composition-1',
        documentTemplateUid: 'tpl-1',
        documentName: '1장',
        assigneeUserUid: null,
        isStyleSource: false,
        expectedPages: null,
        sortOrder: 0,
      },
    ],
    createdAt: '2026-12-21T00:00:00.000Z',
    updatedAt: '2026-12-21T00:00:00.000Z',
  };

  it('renders items and supports add/remove', async () => {
    const user = userEvent.setup();
    render(
      <BookCompositionDialog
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
      <BookCompositionDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        composition={composition}
      />,
    );
    const nameInput = screen.getByLabelText('북 구성 템플릿 이름');
    await user.clear(nameInput);
    await user.type(nameInput, '수정된 구성');
    await user.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => {
      expect(fetchApi).toHaveBeenCalledWith('/book-compositions/composition-1', {
        method: 'PATCH',
        body: JSON.stringify({
          name: '수정된 구성',
          description: null,
          numberingOptions: null,
        }),
      });
      expect(fetchApi).toHaveBeenCalledWith('/book-compositions/composition-1/items', {
        method: 'PUT',
        body: JSON.stringify({
          items: [{ documentTemplateUid: 'tpl-1', documentName: '1장', isStyleSource: true }],
        }),
      });
    });
  });

  it('submits expectedPages only when entered', async () => {
    const user = userEvent.setup();
    render(
      <BookCompositionDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        composition={composition}
      />,
    );
    const expectedInput = await screen.findByLabelText('예정 쪽수');
    await user.type(expectedInput, '12');
    await user.tab();
    await user.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => {
      expect(fetchApi).toHaveBeenCalledWith('/book-compositions/composition-1/items', {
        method: 'PUT',
        body: JSON.stringify({
          items: [
            {
              documentTemplateUid: 'tpl-1',
              documentName: '1장',
              isStyleSource: true,
              expectedPages: 12,
            },
          ],
        }),
      });
    });
  });

  it('selects a single style source via radio and commits one isStyleSource', async () => {
    const user = userEvent.setup();
    const twoItemComposition: BookCompositionResponse = {
      ...composition,
      items: [
        { ...composition.items[0]!, uid: 'item-1', documentName: '1장', sortOrder: 0 },
        {
          ...composition.items[0]!,
          uid: 'item-2',
          documentName: '2장',
          sortOrder: 1,
          isStyleSource: false,
        },
      ],
    };
    render(
      <BookCompositionDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        composition={twoItemComposition}
      />,
    );
    await screen.findByLabelText('1번 문서명');
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(2);
    expect(radios[0]?.getAttribute('aria-checked')).toBe('true');
    await user.click(radios[1]!);
    await user.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => {
      expect(fetchApi).toHaveBeenCalledWith('/book-compositions/composition-1/items', {
        method: 'PUT',
        body: JSON.stringify({
          items: [
            { documentTemplateUid: 'tpl-1', documentName: '1장', isStyleSource: false },
            { documentTemplateUid: 'tpl-1', documentName: '2장', isStyleSource: true },
          ],
        }),
      });
    });
  });

  it('saves numbering defaults through PATCH', async () => {
    const user = userEvent.setup();
    render(
      <BookCompositionDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        composition={composition}
      />,
    );
    await screen.findByLabelText('1번 문서명');
    await user.click(screen.getByLabelText('페이지 번호 연속 규칙'));
    await user.click(await screen.findByRole('option', { name: '다음 홀수 쪽에서 시작' }));
    await user.click(screen.getByLabelText('페이지 번호 범위'));
    await user.click(await screen.findByRole('option', { name: '문서' }));
    await user.click(screen.getByLabelText('빈 쪽 삽입'));
    await user.click(await screen.findByRole('option', { name: '삽입' }));
    await user.click(screen.getByLabelText('번호 자동 갱신'));
    await user.click(await screen.findByRole('option', { name: '자동 갱신 안 함' }));
    await user.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => {
      expect(fetchApi).toHaveBeenCalledWith('/book-compositions/composition-1', {
        method: 'PATCH',
        body: JSON.stringify({
          name: '기존 구성',
          description: null,
          numberingOptions: {
            pageOrder: 'continue-on-next-odd',
            insertBlankPage: true,
            autoUpdatePageAndSectionNumbers: false,
            pageCountScope: 'document',
          },
        }),
      });
    });
  });

  it('sends null numberingOptions when defaults are cleared', async () => {
    const user = userEvent.setup();
    const compositionWithNumbering: BookCompositionResponse = {
      ...composition,
      numberingOptions: {
        pageOrder: 'continue-from-previous',
        insertBlankPage: true,
        autoUpdatePageAndSectionNumbers: false,
        pageCountScope: 'book',
      },
    };
    render(
      <BookCompositionDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        composition={compositionWithNumbering}
      />,
    );
    await screen.findByLabelText('1번 문서명');
    for (const label of [
      '페이지 번호 연속 규칙',
      '페이지 번호 범위',
      '빈 쪽 삽입',
      '번호 자동 갱신',
    ]) {
      await user.click(screen.getByLabelText(label));
      await user.click(await screen.findByRole('option', { name: '기본값' }));
    }
    await user.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => {
      expect(fetchApi).toHaveBeenCalledWith('/book-compositions/composition-1', {
        method: 'PATCH',
        body: JSON.stringify({
          name: '기존 구성',
          description: null,
          numberingOptions: null,
        }),
      });
    });
  });

  it('rejects non-integer or less-than-1 expectedPages in client validation', () => {
    const baseItem: BookCompositionItemForm = {
      key: 'k1',
      documentTemplateUid: 'tpl-1',
      documentName: '1장',
      assigneeUserUid: '',
      isStyleSource: true,
      expectedPages: '',
      sourceSlotUid: '',
    };

    expect(validateBookCompositionItems([baseItem])).toBeNull();
    expect(validateBookCompositionItems([{ ...baseItem, expectedPages: '1' }])).toBeNull();
    expect(validateBookCompositionItems([{ ...baseItem, expectedPages: '0' }])).toBe(
      '1번 항목의 예정 쪽수는 1 이상의 정수여야 합니다.',
    );
    expect(validateBookCompositionItems([{ ...baseItem, expectedPages: '1.5' }])).toBe(
      '1번 항목의 예정 쪽수는 1 이상의 정수여야 합니다.',
    );
  });
});
