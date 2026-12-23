import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FontResponse } from '@publix/dtp-dto';
import { FontDialog } from './font-dialog';

beforeEach(() => {
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: {
      values: () => ([] as FontFace[]).values(),
      add: vi.fn(),
      delete: vi.fn(),
    },
  });
});

afterEach(() => {
  cleanup();
});

const font: FontResponse = {
  uid: '11111111-1111-4111-8111-111111111111',
  companyUid: 'company-1',
  titleUid: null,
  name: 'Noto Sans KR',
  description: '본문 글꼴',
  fileName: 'NotoSansKR.ttf',
  fileSize: 1536,
  extension: 'ttf',
  sort: 2,
  isUse: true,
  createdAt: '2026-12-22T00:00:00.000Z',
  updatedAt: '2026-12-22T00:00:00.000Z',
};

describe('FontDialog', () => {
  it('shows the CTS-style auto-filled fileName field and an inline error when no file is selected', async () => {
    const onSubmit = vi.fn(async () => undefined);
    render(
      <FontDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        titles={[]}
        onLoadData={vi.fn()}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );

    const fileNameInput = screen.getByLabelText(/파일명/) as HTMLInputElement;
    expect(fileNameInput.readOnly).toBe(true);
    expect(fileNameInput.placeholder).toBe('파일 선택 시 자동 입력됩니다');

    fireEvent.submit(document.getElementById('font-form')!);
    expect(await screen.findByText('글꼴 파일을 선택하세요.')).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('loads and submits the editable fileName and disabled file size in edit mode', async () => {
    const onLoadData = vi.fn(async () => font);
    const onSubmit = vi.fn(async () => undefined);
    render(
      <FontDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        font={font}
        titles={[]}
        onLoadData={onLoadData}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );

    await waitFor(() => {
      expect(onLoadData).toHaveBeenCalledWith(font.uid);
    });
    const fileNameInput = (await screen.findByDisplayValue('NotoSansKR.ttf')) as HTMLInputElement;
    expect(fileNameInput.readOnly).toBe(false);
    const fileSizeInput = screen.getByDisplayValue('1.5 KB') as HTMLInputElement;
    expect(fileSizeInput.disabled).toBe(true);

    fireEvent.change(fileNameInput, { target: { value: 'Renamed.ttf' } });
    fireEvent.submit(document.getElementById('font-form')!);

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(
        {
          name: 'Noto Sans KR',
          description: '본문 글꼴',
          fileName: 'Renamed.ttf',
          sort: 2,
          isUse: true,
          titleUid: '',
        },
        true,
        font.uid,
        undefined,
      );
    });
  });
});
