import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  DocumentResponse,
  DocumentTemplateResponse,
} from '@publix/dtp-dto';
import type { BookDocumentEntry } from 'layout-element/react';
import {
  useDocumentPicker,
  type UseDocumentPickerParams,
} from './document-picker-dialog';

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

const mocks = vi.hoisted(() => ({
  fetchApi: vi.fn(),
}));

vi.mock('@publix/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@publix/core')>()),
  fetchApi: (...args: unknown[]) => mocks.fetchApi(...args),
}));

const baseTemplate = (uid: string, name: string): DocumentTemplateResponse => ({
  uid,
  companyUid: 'c1',
  titleUid: 'title-1',
  name,
  description: null,
  sort: 0,
  isUse: true,
  createdAt: '2026-12-22T00:00:00.000Z',
  updatedAt: '2026-12-22T00:00:00.000Z',
});

const baseDocument = (uid: string, title: string): DocumentResponse => ({
  uid,
  companyUid: 'c1',
  editionUid: 'edition-1',
  title,
  storageUid: `doc/${uid}.json`,
  version: 1,
  isLock: false,
  lockUserUid: null,
  lockUserName: null,
  lockExpiresAt: null,
  createdUserUid: 'u1',
  updatedUserUid: 'u1',
  createdAt: '2026-12-22T00:00:00.000Z',
  updatedAt: '2026-12-22T00:00:00.000Z',
} as unknown as DocumentResponse);

const installFetchMock = (options: {
  documents?: DocumentResponse[];
  templates?: DocumentTemplateResponse[];
  createdTemplate?: DocumentTemplateResponse;
}): void => {
  mocks.fetchApi.mockImplementation(async (endpoint: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (endpoint.startsWith('/documents?') && method === 'GET') {
      const items = options.documents ?? [];
      return { items, total: items.length };
    }
    if (endpoint.startsWith('/document-templates?') && method === 'GET') {
      const items = options.templates ?? [];
      return { items, total: items.length };
    }
    if (endpoint === '/document-templates' && method === 'POST') {
      return options.createdTemplate ?? baseTemplate('created-template', '새 템플릿');
    }
    return undefined;
  });
};

const Harness = ({
  params,
  onResult,
}: {
  params: UseDocumentPickerParams;
  onResult: (entries: BookDocumentEntry[] | null) => void;
}): React.ReactElement => {
  const { pickDocumentsToAdd, pickerElement } = useDocumentPicker(params);
  return (
    <>
      <button
        type="button"
        onClick={() => void pickDocumentsToAdd().then(onResult)}
      >
        피커 열기
      </button>
      {pickerElement}
    </>
  );
};

beforeEach(() => {
  mocks.fetchApi.mockReset();
});

afterEach(() => {
  cleanup();
});

const openNewMode = async (): Promise<void> => {
  fireEvent.click(screen.getByRole('button', { name: '피커 열기' }));
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByRole('button', { name: '새 문서 만들기' }));
};

describe('useDocumentPicker', () => {
  it('selects existing documents and returns existing-format entries', async () => {
    installFetchMock({
      documents: [baseDocument('doc-1', '기존 문서 1')],
    });
    const onResult = vi.fn();
    render(
      <Harness
        params={{ editionUid: 'edition-1', titleUid: 'title-1' }}
        onResult={onResult}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '피커 열기' }));
    await screen.findByText('기존 문서 1');
    fireEvent.click(screen.getByRole('checkbox', { name: '행 선택' }));
    fireEvent.click(screen.getByRole('button', { name: '추가' }));
    await waitFor(() => {
      expect(onResult).toHaveBeenCalledWith([
        { id: 'doc-1', title: '기존 문서 1', sourceRef: 'doc-1' },
      ]);
    });
  });

  it('creates a new-document entry, registers it, and returns a non-UUID sourceRef', async () => {
    installFetchMock({
      templates: [baseTemplate('tpl-1', '기본 템플릿')],
    });
    const registerNewDocument = vi.fn();
    const onResult = vi.fn();
    render(
      <Harness
        params={{
          editionUid: 'edition-1',
          titleUid: 'title-1',
          registerNewDocument,
        }}
        onResult={onResult}
      />,
    );
    await openNewMode();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/문서명/), '새 문서');
    await waitFor(() => {
      expect(screen.getByLabelText(/문서 템플릿/).textContent).not.toContain('불러오는 중');
    });
    await user.click(screen.getByLabelText(/문서 템플릿/));
    await user.click(await screen.findByRole('option', { name: '기본 템플릿' }));
    fireEvent.click(screen.getByRole('button', { name: '추가' }));

    await waitFor(() => {
      expect(registerNewDocument).toHaveBeenCalledTimes(1);
    });
    const registered = registerNewDocument.mock.calls[0]?.[0] as {
      id: string;
      title: string;
      templateUid: string;
    };
    expect(registered.title).toBe('새 문서');
    expect(registered.templateUid).toBe('tpl-1');
    await waitFor(() => {
      expect(onResult).toHaveBeenCalledWith([
        {
          id: registered.id,
          title: '새 문서',
          sourceRef: `new-document:${registered.id}`,
        },
      ]);
    });
    expect(`new-document:${registered.id}`).not.toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
  });

  it('shows validation errors and does not resolve for blank title or missing template', async () => {
    installFetchMock({ templates: [baseTemplate('tpl-1', '기본 템플릿')] });
    const onResult = vi.fn();
    render(
      <Harness
        params={{ editionUid: 'edition-1', titleUid: 'title-1' }}
        onResult={onResult}
      />,
    );
    await openNewMode();
    fireEvent.click(screen.getByRole('button', { name: '추가' }));
    expect(await screen.findByText('문서명을 입력하세요')).toBeTruthy();
    expect(screen.getAllByText('문서 템플릿을 선택하세요').length).toBeGreaterThan(0);
    expect(onResult).not.toHaveBeenCalled();
  });

  it('preselects preferredTemplateUid and shows the template label without raw uid', async () => {
    installFetchMock({
      templates: [
        baseTemplate('tpl-1', '템플릿 하나'),
        baseTemplate('tpl-2', '템플릿 둘'),
      ],
    });
    render(
      <Harness
        params={{
          editionUid: 'edition-1',
          titleUid: 'title-1',
          preferredTemplateUid: 'tpl-2',
        }}
        onResult={vi.fn()}
      />,
    );
    await openNewMode();
    await waitFor(() => {
      const trigger = screen.getByLabelText(/문서 템플릿/);
      expect(trigger.textContent).toContain('템플릿 둘');
      expect(trigger.textContent).not.toContain('tpl-2');
    });
  });

  it('merges and selects a template created from a paper spec', async () => {
    const created = baseTemplate('created-1', '새 용지 템플릿');
    installFetchMock({ templates: [], createdTemplate: created });
    const user = userEvent.setup();
    render(
      <Harness
        params={{ editionUid: 'edition-1', titleUid: 'title-1' }}
        onResult={vi.fn()}
      />,
    );
    await openNewMode();
    await waitFor(() => {
      expect(mocks.fetchApi).toHaveBeenCalledWith(expect.stringContaining('/document-templates?titleUid='));
    });
    await user.click(screen.getByRole('button', { name: '새 용지 규격으로 만들기' }));
    expect(await screen.findByText('문서 규격 설정')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '확인' }));
    expect(await screen.findByText('용지 규격으로 템플릿 만들기')).toBeTruthy();
    const nameInput = screen.getByLabelText('템플릿 이름');
    await user.clear(nameInput);
    await user.type(nameInput, '새 용지 템플릿');
    await user.click(screen.getByRole('button', { name: '만들기' }));
    await waitFor(() => {
      expect(
        screen.getByLabelText(/문서 템플릿/).textContent,
      ).toContain('새 용지 템플릿');
    });
    expect(screen.getByLabelText(/문서 템플릿/).textContent).not.toContain('created-1');
  });

  it('disables the new-document mode and shows guidance when titleUid is empty', async () => {
    installFetchMock({ documents: [] });
    render(
      <Harness
        params={{ editionUid: 'edition-1', titleUid: '' }}
        onResult={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '피커 열기' }));
    await screen.findByRole('dialog');
    const newButton = screen.getByRole('button', { name: '새 문서 만들기' }) as HTMLButtonElement;
    expect(newButton.disabled).toBe(true);
    expect(
      screen.getByText('새 문서를 만들려면 발행 단위와 출판물 정보가 필요합니다.'),
    ).toBeTruthy();
  });
});
