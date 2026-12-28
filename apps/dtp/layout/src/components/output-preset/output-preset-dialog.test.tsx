import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SPOT_COLOR_POLICY_LABELS } from '@publix/dto';
import type { OutputPresetResponse } from '@publix/dtp-dto';

const { toastAdd } = vi.hoisted(() => ({ toastAdd: vi.fn() }));

vi.mock('@publix/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@publix/ui')>();
  return {
    ...actual,
    toast: { add: toastAdd },
  };
});

import { buildOutputPresetPayload, OutputPresetDialog, type OutputPresetForm } from './output-preset-dialog';
import { formatEnabledFlags, formatOutputTarget } from './columns';

class PointerEventShim extends MouseEvent {
  constructor(type: string, init?: PointerEventInit) {
    super(type, init);
  }
}
if (typeof (globalThis as { PointerEvent?: unknown }).PointerEvent === 'undefined') {
  Object.defineProperty(globalThis, 'PointerEvent', {
    value: PointerEventShim,
    configurable: true,
    writable: true,
  });
}

afterEach(() => {
  cleanup();
});

const emptyTarget = (): OutputPresetForm['pdfTarget'] => ({
  enabled: false,
  type: 'LOCAL',
  filename: '',
  ftp_host: '',
  ftp_port: '21',
  ftp_user: '',
  ftp_passwd: '',
});

const baseForm = (): OutputPresetForm => ({
  name: '기본 프리셋',
  enablePdf: false,
  enablePressPdf: false,
  enableTiff: false,
  enableCropMarks: false,
  enableBleedMarks: false,
  pdfTarget: emptyTarget(),
  pressPdfTarget: emptyTarget(),
  tiffTarget: emptyTarget(),
  pdfStandard: 'NONE',
  pdfx4OutputIntent: null,
  spotColorPolicy: 'convert-to-process',
  pdfx1aVersion: '2001',
  pdfx1aFlattenDpi: '',
  pdfx1aFlattenQuality: '',
});

describe('output preset helpers', () => {
  it('rejects an empty name', (): void => {
    const result = buildOutputPresetPayload({ ...baseForm(), name: ' ' });
    expect(result.ok).toBe(false);
  });

  it('rejects enabling press PDF and TIFF together', (): void => {
    const result = buildOutputPresetPayload({ ...baseForm(), enablePressPdf: true, enableTiff: true });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('동시에');
  });

  it('requires a filename for an enabled target', (): void => {
    const form = baseForm();
    form.pdfTarget = { ...emptyTarget(), enabled: true };
    const result = buildOutputPresetPayload(form);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('파일명');
  });

  it('validates FTP port range for FTP targets', (): void => {
    const form = baseForm();
    form.pressPdfTarget = {
      ...emptyTarget(),
      enabled: true,
      type: 'FTP',
      filename: 'press.pdf',
      ftp_host: 'ftp.example.com',
      ftp_port: '70000',
    };
    const result = buildOutputPresetPayload(form);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('FTP 포트');
  });

  it('requires a non-blank ftp_host for FTP targets', (): void => {
    const form = baseForm();
    form.pressPdfTarget = {
      ...emptyTarget(),
      enabled: true,
      type: 'FTP',
      filename: 'press.pdf',
      ftp_host: '   ',
      ftp_port: '21',
    };
    const result = buildOutputPresetPayload(form);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('FTP 호스트');
  });

  it('builds null targets when disabled and FTP details when enabled', (): void => {
    const form: OutputPresetForm = {
      ...baseForm(),
      enablePdf: true,
      enablePressPdf: true,
      enableCropMarks: true,
      pdfTarget: { ...emptyTarget(), enabled: true, filename: 'book.pdf' },
      pressPdfTarget: {
        enabled: true,
        type: 'FTP',
        filename: 'press.pdf',
        ftp_host: 'ftp.example.com',
        ftp_port: '2121',
        ftp_user: 'user',
        ftp_passwd: 'secret',
      },
    };
    const result = buildOutputPresetPayload(form);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.payload.pdfTarget).toEqual({
      type: 'LOCAL',
      filename: 'book.pdf',
      ftp_port: 21,
    });
    expect(result.payload.pressPdfTarget).toEqual({
      type: 'FTP',
      filename: 'press.pdf',
      ftp_host: 'ftp.example.com',
      ftp_port: 2121,
      ftp_user: 'user',
      ftp_passwd: 'secret',
    });
    expect(result.payload.tiffTarget).toBeNull();
  });

  it('formats enabled flags and output targets for table columns', (): void => {
    expect(
      formatEnabledFlags({
        enablePdf: false,
        enablePressPdf: true,
        enableTiff: false,
        enableCropMarks: true,
        enableBleedMarks: false,
      }),
    ).toBe('인쇄 PDF, 재단선');
    expect(
      formatEnabledFlags({
        enablePdf: false,
        enablePressPdf: false,
        enableTiff: false,
        enableCropMarks: false,
        enableBleedMarks: false,
      }),
    ).toBe('—');
    expect(formatOutputTarget({ type: 'LOCAL', filename: 'a.pdf', ftp_port: 21 }, true)).toBe('로컬: a.pdf');
    expect(formatOutputTarget({ type: 'LOCAL', filename: 'a.pdf', ftp_port: 21 }, false)).toBe('—');
    expect(formatOutputTarget(null, true)).toBe('—');
    expect(formatOutputTarget(null, false)).toBe('—');
  });

  it('builds PDF/X-4 fields and rejects invalid PDF/X-4 combinations', (): void => {
    const valid = buildOutputPresetPayload({
      ...baseForm(),
      enablePressPdf: true,
      pdfStandard: 'PDFX4',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'preserve',
    });
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.payload.pdfStandard).toBe('PDFX4');
      expect(valid.payload.pdfx4OutputIntent).toBe('fogra39');
      expect(valid.payload.spotColorPolicy).toBe('preserve');
    }

    const missingIntent = buildOutputPresetPayload({
      ...baseForm(),
      enablePressPdf: true,
      pdfStandard: 'PDFX4',
    });
    expect(missingIntent.ok).toBe(false);
    if (!missingIntent.ok) expect(missingIntent.message).toContain('ICC 프로파일');

    const noPress = buildOutputPresetPayload({
      ...baseForm(),
      pdfStandard: 'PDFX4',
      pdfx4OutputIntent: 'fogra39',
    });
    expect(noPress.ok).toBe(false);

    const none = buildOutputPresetPayload({
      ...baseForm(),
      pdfStandard: 'NONE',
      pdfx4OutputIntent: null,
      spotColorPolicy: 'convert-to-process',
    });
    expect(none.ok).toBe(true);
    if (none.ok) {
      expect(none.payload.pdfStandard).toBe('NONE');
      expect(none.payload.pdfx4OutputIntent).toBeNull();
      expect(none.payload.spotColorPolicy).toBe('convert-to-process');
    }
  });

  it('validates max lengths using createOutputPresetSchema', (): void => {
    const longName = buildOutputPresetPayload({ ...baseForm(), name: 'a'.repeat(129) });
    expect(longName.ok).toBe(false);
    if (!longName.ok) expect(longName.message).toContain('프리셋명');

    const longFilename = buildOutputPresetPayload({
      ...baseForm(),
      pdfTarget: { ...emptyTarget(), enabled: true, filename: 'f'.repeat(513) },
    });
    expect(longFilename.ok).toBe(false);
    if (!longFilename.ok) expect(longFilename.message).toContain('파일명');

    const longFtpHost = buildOutputPresetPayload({
      ...baseForm(),
      pressPdfTarget: {
        ...emptyTarget(),
        enabled: true,
        type: 'FTP',
        filename: 'press.pdf',
        ftp_host: 'h'.repeat(256),
      },
    });
    expect(longFtpHost.ok).toBe(false);
    if (!longFtpHost.ok) expect(longFtpHost.message).toContain('FTP 호스트');
  });

  it('joins distinct validation issue messages instead of truncating to the first issue', (): void => {
    const result = buildOutputPresetPayload({
      ...baseForm(),
      name: '',
      pressPdfTarget: {
        ...emptyTarget(),
        enabled: true,
        type: 'FTP',
        filename: 'press.pdf',
        ftp_host: '   ',
        ftp_port: '21',
      },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain('프리셋명');
      expect(result.message).toContain('FTP 호스트');
    }
  });
});


const makePresetResponse = (
  overrides: Partial<OutputPresetResponse> = {},
): OutputPresetResponse => ({
  uid: '11111111-1111-4111-8111-111111111111',
  companyUid: 'comp-1',
  name: 'PDFX4 프리셋',
  enablePdf: false,
  enablePressPdf: true,
  enableTiff: false,
  enableCropMarks: false,
  enableBleedMarks: false,
  pdfTarget: null,
  pressPdfTarget: { type: 'LOCAL', filename: 'press.pdf', ftp_port: 21 },
  tiffTarget: null,
  pdfStandard: 'PDFX4',
  pdfx4OutputIntent: 'fogra39',
  spotColorPolicy: 'preserve',
  pdfx1aVersion: null,
  pdfx1aFlattenDpi: null,
  pdfx1aFlattenQuality: null,
  createdAt: '2026-12-24T00:00:00.000Z',
  updatedAt: '2026-12-24T00:00:00.000Z',
  ...overrides,
});

const pickOption = async (comboboxName: string, optionName: string): Promise<void> => {
  const trigger = screen.getByRole('combobox', { name: comboboxName });
  fireEvent.click(trigger);
  await waitFor(() => {
    expect(screen.getByRole('option', { name: optionName })).toBeTruthy();
  });
  const option = screen.getByRole('option', { name: optionName });
  fireEvent.pointerDown(option);
  fireEvent.click(option);
  await waitFor(() => {
    expect(trigger.textContent).toContain(optionName);
  });
};

describe('OutputPresetDialog — PDF/X-4 UI', () => {
  it('이전 PDF/X-4 설정을 로드해 라벨로 표시한다', async () => {
    const fresh = makePresetResponse();
    render(
      <OutputPresetDialog
        open
        preset={fresh}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => fresh)}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'PDF 표준' }).textContent).toContain('PDF/X-4');
      expect(screen.getByRole('combobox', { name: 'ICC 프로파일' }).textContent).toContain('FOGRA39 (ISO Coated v2 ECI)');
      expect(screen.getByRole('combobox', { name: '특별색 정책' }).textContent).toContain(SPOT_COLOR_POLICY_LABELS.preserve);
    });
  });

  it('새 필드를 선택해 저장하고 해제·TIFF 활성화 시 초기화한다', async () => {
    const onSubmit = vi.fn(async (_payload: unknown) => undefined);
    render(
      <OutputPresetDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => makePresetResponse())}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    fireEvent.change(screen.getByLabelText(/프리셋명/), { target: { value: '신문' } });
    fireEvent.click(screen.getByRole('checkbox', { name: '인쇄 PDF' }));
    await pickOption('PDF 표준', 'PDF/X-4');
    await pickOption('ICC 프로파일', 'FOGRA39 (ISO Coated v2 ECI)');
    await pickOption('특별색 정책', '특별색 보존');
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      pdfStandard: 'PDFX4',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'preserve',
    });

    cleanup();
    const onSubmit2 = vi.fn(async (_payload: unknown) => undefined);
    const fresh = makePresetResponse();
    render(
      <OutputPresetDialog
        open
        preset={fresh}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => fresh)}
        onSubmit={onSubmit2}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'PDF 표준' }).textContent).toContain('PDF/X-4');
    });
    fireEvent.click(screen.getByRole('checkbox', { name: 'TIFF' }));
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(onSubmit2).toHaveBeenCalledTimes(1));
    expect(onSubmit2.mock.calls[0]?.[0]).toMatchObject({
      enableTiff: true,
      enablePressPdf: false,
      pdfStandard: 'NONE',
      pdfx4OutputIntent: null,
      spotColorPolicy: 'convert-to-process',
    });

    cleanup();
    const onSubmit3 = vi.fn(async (_payload: unknown) => undefined);
    render(
      <OutputPresetDialog
        open
        preset={fresh}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => fresh)}
        onSubmit={onSubmit3}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'PDF 표준' }).textContent).toContain('PDF/X-4');
    });
    fireEvent.click(screen.getByRole('checkbox', { name: '인쇄 PDF' }));
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(onSubmit3).toHaveBeenCalledTimes(1));
    expect(onSubmit3.mock.calls[0]?.[0]).toMatchObject({
      enablePressPdf: false,
      pdfStandard: 'NONE',
      pdfx4OutputIntent: null,
      spotColorPolicy: 'convert-to-process',
    });
  });

  it('유효하지 않은 PDF/X-4 조합을 오류 Alert로 표시한다', async () => {
    toastAdd.mockClear();
    render(
      <OutputPresetDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => makePresetResponse())}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    fireEvent.change(screen.getByLabelText(/프리셋명/), { target: { value: '오류' } });
    fireEvent.click(screen.getByRole('checkbox', { name: '인쇄 PDF' }));
    await pickOption('PDF 표준', 'PDF/X-4');
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('ICC 프로파일');
    expect(toastAdd).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
  });

  it('알 수 없는 저장된 ICC 프로파일이 로드되면 경고 Alert를 표시하고 재선택 전 저장 시에도 경고를 유지한다', async () => {
    const unknownPreset = makePresetResponse({
      pdfx4OutputIntent: 'legacy-preset',
    });
    const onSubmit = vi.fn(async () => undefined);
    render(
      <OutputPresetDialog
        open
        preset={unknownPreset}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => unknownPreset)}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('legacy-preset');

    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => {
      const combined = screen.getAllByRole('alert').map((el) => el.textContent ?? '').join(' ');
      expect(combined).toContain('legacy-preset');
      expect(combined).toContain('ICC 프로파일');
    });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('PDF/X-4에서 없음(NONE)으로 전환하면 ICC 프로파일과 특별색 정책을 초기화한다', async () => {
    const fresh = makePresetResponse();
    const onSubmit = vi.fn(async (_payload: unknown) => undefined);
    render(
      <OutputPresetDialog
        open
        preset={fresh}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => fresh)}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'PDF 표준' }).textContent).toContain('PDF/X-4');
    });
    await pickOption('PDF 표준', '없음');
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      pdfStandard: 'NONE',
      pdfx4OutputIntent: null,
      spotColorPolicy: 'convert-to-process',
    });
  });

  it('서버 저장 오류를 Alert(role=alert)로 표시한다', async () => {
    const onSubmit = vi.fn(async () => {
      throw new Error('서버 저장에 실패했습니다.');
    });
    render(
      <OutputPresetDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => makePresetResponse())}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    fireEvent.change(screen.getByLabelText(/프리셋명/), { target: { value: '실패 테스트' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('서버 저장에 실패했습니다.');
  });

  it('enablePressPdf가 꺼져 있으면 PDF/X-4 관련 선택이 비활성화된다', () => {
    render(
      <OutputPresetDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => makePresetResponse())}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    expect(screen.getByRole('combobox', { name: 'PDF 표준' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('combobox', { name: 'ICC 프로파일' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('combobox', { name: '특별색 정책' }).hasAttribute('disabled')).toBe(true);
  });

  it('NONE 상태의 더러운 pdfx4OutputIntent/spotColorPolicy를 초기화하고 undefined 의도는 경고를 띄우지 않는다', async () => {
    const dirtyNone = makePresetResponse({
      pdfStandard: 'NONE',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'preserve',
    });
    const onSubmit = vi.fn(async (_payload: unknown) => undefined);
    const { rerender } = render(
      <OutputPresetDialog
        open
        preset={dirtyNone}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => dirtyNone)}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'PDF 표준' }).textContent).toContain('없음');
    });
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      pdfStandard: 'NONE',
      pdfx4OutputIntent: null,
      spotColorPolicy: 'convert-to-process',
    });

    const undefinedIntent = makePresetResponse({
      uid: '22222222-2222-4222-8222-222222222222',
      pdfStandard: 'PDFX4',
      pdfx4OutputIntent: undefined as unknown as OutputPresetResponse['pdfx4OutputIntent'],
    });
    rerender(
      <OutputPresetDialog
        open
        preset={undefinedIntent}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => undefinedIntent)}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'PDF 표준' }).textContent).toContain('PDF/X-4');
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('로딩/제출 중 버튼이 비활성화되고 삭제 실패 시 Alert를 표시하며 저장 성공 시 토스트를 띄우지 않는다', async () => {
    toastAdd.mockClear();
    let resolveLoad: ((value: OutputPresetResponse) => void) | undefined;
    const onLoadData = vi.fn(() => new Promise<OutputPresetResponse>((resolve) => {
      resolveLoad = resolve;
    }));
    const fresh = makePresetResponse();
    const { rerender } = render(
      <OutputPresetDialog
        open
        preset={fresh}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={onLoadData}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => {
          throw new Error('삭제 실패 오류');
        })}
      />,
    );
    expect(screen.getByRole('button', { name: '저장' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: '삭제' }).hasAttribute('disabled')).toBe(true);
    resolveLoad?.(fresh);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '저장' }).hasAttribute('disabled')).toBe(false);
    });

    let resolveSubmit: (() => void) | undefined;
    const onSubmit = vi.fn(() => new Promise<void>((resolve) => {
      resolveSubmit = resolve;
    }));
    rerender(
      <OutputPresetDialog
        open
        preset={fresh}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={onLoadData}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => {
          throw new Error('삭제 실패 오류');
        })}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '취소' }).hasAttribute('disabled')).toBe(true);
      expect((screen.getByLabelText(/프리셋명/) as HTMLInputElement).matches(':disabled')).toBe(true);
    });
    resolveSubmit?.();
    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
    expect(toastAdd).not.toHaveBeenCalled();

    cleanup();
    render(
      <OutputPresetDialog
        open
        preset={fresh}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => fresh)}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => {
          throw new Error('삭제 실패 오류');
        })}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '삭제' }).hasAttribute('disabled')).toBe(false);
    });
    fireEvent.click(screen.getByRole('button', { name: '삭제' }));
    const confirmDelete = await screen.findAllByRole('button', { name: '삭제' });
    fireEvent.click(confirmDelete[confirmDelete.length - 1] as HTMLElement);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('삭제 실패 오류');
  });

  it('onLoadData 실패 시 이전 레코드 데이터를 비우고 저장/삭제 버튼을 비활성화한다', async () => {
    const onSubmit = vi.fn(async () => undefined);
    const onDelete = vi.fn(async () => undefined);
    const recordA = makePresetResponse({ uid: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: '레코드 A' });
    const recordB = makePresetResponse({ uid: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', name: '레코드 B' });
    const onLoadData = vi.fn(async (uid: string) => {
      if (uid === recordA.uid) return recordA;
      throw new Error('불러오기 실패');
    });
    const { rerender } = render(
      <OutputPresetDialog
        open
        preset={recordA}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={onLoadData}
        onSubmit={onSubmit}
        onDelete={onDelete}
      />,
    );
    await waitFor(() => {
      expect((screen.getByLabelText(/프리셋명/) as HTMLInputElement).value).toBe('레코드 A');
    });

    rerender(
      <OutputPresetDialog
        open
        preset={recordB}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={onLoadData}
        onSubmit={onSubmit}
        onDelete={onDelete}
      />,
    );
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('불러오기 실패');
    expect((screen.getByLabelText(/프리셋명/) as HTMLInputElement).value).toBe('');
    expect(screen.getByRole('button', { name: '저장' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: '삭제' }).hasAttribute('disabled')).toBe(true);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('FTP 대상 검증 실패 시 aria-invalid와 Alert로 호스트·포트 오류를 모두 표시한다', async () => {
    const onSubmit = vi.fn(async () => undefined);
    render(
      <OutputPresetDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => makePresetResponse())}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    fireEvent.change(screen.getByLabelText(/프리셋명/), { target: { value: 'FTP 프리셋' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'PDF' }));
    await pickOption('전송 방식', 'FTP');
    fireEvent.change(screen.getByLabelText('파일명'), { target: { value: 'out.pdf' } });
    const portInput = screen.getByLabelText('FTP 포트') as HTMLInputElement;
    fireEvent.change(portInput, { target: { value: '70000' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('FTP 호스트');
    expect(alert.textContent).toContain('FTP 포트');
    expect(screen.getByLabelText('FTP 호스트').getAttribute('aria-invalid')).toBe('true');
    expect(portInput.getAttribute('aria-invalid')).toBe('true');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('알 수 없는 ICC 프로파일 경고 Alert는 NONE 전환·인쇄 PDF 해제·TIFF 활성화·유효 ICC 프로파일 선택 시 지워진다', async () => {
    const unknownPreset = makePresetResponse({ pdfx4OutputIntent: 'legacy-preset' });
    render(
      <OutputPresetDialog
        open
        preset={unknownPreset}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => unknownPreset)}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await screen.findByRole('alert');
    await pickOption('PDF 표준', '없음');
    expect(screen.queryByRole('alert')).toBeNull();

    cleanup();
    render(
      <OutputPresetDialog
        open
        preset={unknownPreset}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => unknownPreset)}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('checkbox', { name: '인쇄 PDF' }));
    expect(screen.queryByRole('alert')).toBeNull();

    cleanup();
    render(
      <OutputPresetDialog
        open
        preset={unknownPreset}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => unknownPreset)}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('checkbox', { name: 'TIFF' }));
    expect(screen.queryByRole('alert')).toBeNull();

    cleanup();
    render(
      <OutputPresetDialog
        open
        preset={unknownPreset}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => unknownPreset)}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await screen.findByRole('alert');
    await pickOption('ICC 프로파일', 'FOGRA39 (ISO Coated v2 ECI)');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('부모 리렌더로 onLoadData 참조가 바뀌어도 미저장 폼 편집을 유지하고 재오픈 시 삭제 확인창을 닫는다', async () => {
    const fresh = makePresetResponse();
    const onLoadData1 = vi.fn(async () => fresh);
    const { rerender } = render(
      <OutputPresetDialog
        open
        preset={fresh}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={onLoadData1}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect((screen.getByLabelText(/프리셋명/) as HTMLInputElement).value).toBe('PDFX4 프리셋');
    });
    fireEvent.change(screen.getByLabelText(/프리셋명/), { target: { value: '편집 중 프리셋' } });

    const onLoadData2 = vi.fn(async () => fresh);
    rerender(
      <OutputPresetDialog
        open
        preset={{ ...fresh }}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={onLoadData2}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    expect((screen.getByLabelText(/프리셋명/) as HTMLInputElement).value).toBe('편집 중 프리셋');
    expect(onLoadData1).toHaveBeenCalledTimes(1);
    expect(onLoadData2).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '삭제' }));
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    rerender(
      <OutputPresetDialog
        open={false}
        preset={fresh}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={onLoadData2}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    rerender(
      <OutputPresetDialog
        open
        preset={fresh}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={onLoadData2}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });
  });

  it('onLoadData 실패 시 폼 입력 필드가 비활성화된다', async () => {
    const fresh = makePresetResponse();
    render(
      <OutputPresetDialog
        open
        preset={fresh}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => {
          throw new Error('로드 실패');
        })}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await screen.findByRole('alert');
    expect((screen.getByLabelText(/프리셋명/) as HTMLInputElement).matches(':disabled')).toBe(true);
  });

  it('FTP 포트를 비운 채 제출하면 UI 검증 오류 Alert와 aria-invalid를 표시한다', async () => {
    const onSubmit = vi.fn(async () => undefined);
    render(
      <OutputPresetDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => makePresetResponse())}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    fireEvent.change(screen.getByLabelText(/프리셋명/), { target: { value: '빈 포트' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'PDF' }));
    await pickOption('전송 방식', 'FTP');
    fireEvent.change(screen.getByLabelText('파일명'), { target: { value: 'out.pdf' } });
    fireEvent.change(screen.getByLabelText('FTP 호스트'), { target: { value: 'ftp.example.com' } });
    const portInput = screen.getByLabelText('FTP 포트') as HTMLInputElement;
    fireEvent.change(portInput, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('FTP 포트');
    expect(portInput.getAttribute('aria-invalid')).toBe('true');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('포맷 플래그에 따라 대상 섹션을 표시하고 해제 시 기존 저장된 대상 값을 보존한다', async () => {
    const fresh = makePresetResponse({
      enablePdf: false,
      enablePressPdf: true,
      enableTiff: false,
      pdfTarget: { type: 'LOCAL', filename: 'saved.pdf', ftp_port: 21 },
      pressPdfTarget: { type: 'LOCAL', filename: 'press.pdf', ftp_port: 21 },
      tiffTarget: null,
    });
    const onSubmit = vi.fn(async (_payload: unknown) => undefined);
    render(
      <OutputPresetDialog
        open
        preset={fresh}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => fresh)}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect(document.getElementById('preset-press-filename')).not.toBeNull();
    });
    expect(document.getElementById('preset-pdf-filename')).toBeNull();
    expect(document.getElementById('preset-tiff-filename')).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'PDF 대상' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: '인쇄 PDF 대상' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'TIFF 대상' })).toBeNull();

    fireEvent.click(screen.getByRole('checkbox', { name: '인쇄 PDF' }));
    expect(document.getElementById('preset-press-filename')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      enablePdf: false,
      enablePressPdf: false,
      pdfTarget: { type: 'LOCAL', filename: 'saved.pdf', ftp_port: 21 },
      pressPdfTarget: { type: 'LOCAL', filename: 'press.pdf', ftp_port: 21 },
      tiffTarget: null,
    });
  });

  it('enablePressPdf 해제 시 인라인 pdfx4OutputIntent fieldError 메시지가 즉시 사라진다', async () => {
    const fresh = makePresetResponse({
      enablePdf: false,
      enablePressPdf: true,
      enableTiff: false,
      pdfStandard: 'PDFX4',
      pdfx4OutputIntent: null,
      spotColorPolicy: 'convert-to-process',
    });
    render(
      <OutputPresetDialog
        open
        preset={fresh}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => fresh)}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect(document.getElementById('preset-pdfx4OutputIntent')).not.toBeNull();
    });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => {
      expect(document.getElementById('preset-pdfx4OutputIntent-error')).not.toBeNull();
    });
    fireEvent.click(screen.getByRole('checkbox', { name: '인쇄 PDF' }));
    await waitFor(() => {
      expect(document.getElementById('preset-pdfx4OutputIntent-error')).toBeNull();
    });
  });
});

describe('OutputPresetDialog — PDF/X-1a UI', () => {
  it('X1A-F03: PDF/X-1a ICC 프로파일 선택에는 CMYK 프리셋만 노출된다', async () => {
    const fresh = makePresetResponse({
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
    });
    render(
      <OutputPresetDialog
        open
        preset={fresh}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => fresh)}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'PDF 표준' }).textContent).toContain('PDF/X-1a:2001');
    });
    fireEvent.click(screen.getByRole('combobox', { name: 'ICC 프로파일' }));
    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'FOGRA39 (ISO Coated v2 ECI)' })).toBeTruthy();
    });
    expect(screen.queryByRole('option', { name: /Grayscale/ })).toBeNull();
    expect(screen.queryByRole('option', { name: /sRGB/ })).toBeNull();
  });

  it('X1A-F03: PDF/X-4에서 Gray/RGB 프리셋을 고른 뒤 PDF/X-1a로 전환하면 ICC 선택을 초기화한다', async () => {
    render(
      <OutputPresetDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => makePresetResponse())}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    fireEvent.change(screen.getByLabelText(/프리셋명/), { target: { value: '전환 테스트' } });
    fireEvent.click(screen.getByRole('checkbox', { name: '인쇄 PDF' }));
    await pickOption('PDF 표준', 'PDF/X-4');
    await pickOption('ICC 프로파일', 'sRGB IEC61966-2.1');
    await pickOption('PDF 표준', 'PDF/X-1a:2001');
    expect(screen.getByRole('combobox', { name: 'ICC 프로파일' }).textContent).toContain('ICC 프로파일을 선택하세요');
  });

  it('PDF/X-1a를 선택하면 평탄화 입력을 표시하고 저장 시 값을 보낸다', async () => {
    const onSubmit = vi.fn(async (_payload: unknown) => undefined);
    render(
      <OutputPresetDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => makePresetResponse())}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    fireEvent.change(screen.getByLabelText(/프리셋명/), { target: { value: 'X1A' } });
    fireEvent.click(screen.getByRole('checkbox', { name: '인쇄 PDF' }));
    expect(screen.queryByLabelText('평탄화 해상도(DPI)')).toBeNull();
    expect(screen.queryByLabelText('평탄화 품질(%)')).toBeNull();

    await pickOption('PDF 표준', 'PDF/X-1a:2001');
    await pickOption('ICC 프로파일', 'FOGRA39 (ISO Coated v2 ECI)');

    const dpiInput = screen.getByLabelText('평탄화 해상도(DPI)') as HTMLInputElement;
    const qualityInput = screen.getByLabelText('평탄화 품질(%)') as HTMLInputElement;
    fireEvent.change(dpiInput, { target: { value: '600' } });
    fireEvent.change(qualityInput, { target: { value: '90' } });

    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      pdfx1aFlattenDpi: 600,
      pdfx1aFlattenQuality: 90,
    });
  });

  it('PDF/X-1a 프리셋을 로드하면 평탄화 값을 표시하고 NONE 전환 시 초기화한다', async () => {
    const fresh = makePresetResponse({
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'preserve',
      pdfx1aFlattenDpi: 600,
      pdfx1aFlattenQuality: 90,
    });
    const onSubmit = vi.fn(async (_payload: unknown) => undefined);
    render(
      <OutputPresetDialog
        open
        preset={fresh}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => fresh)}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'PDF 표준' }).textContent).toContain('PDF/X-1a:2001');
    });
    expect((screen.getByLabelText('평탄화 해상도(DPI)') as HTMLInputElement).value).toBe('600');
    expect((screen.getByLabelText('평탄화 품질(%)') as HTMLInputElement).value).toBe('90');

    await pickOption('PDF 표준', '없음');
    expect(screen.queryByLabelText('평탄화 해상도(DPI)')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const payload = onSubmit.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload).toMatchObject({
      pdfStandard: 'NONE',
      pdfx4OutputIntent: null,
      spotColorPolicy: 'convert-to-process',
    });
    expect('pdfx1aFlattenDpi' in payload).toBe(false);
    expect('pdfx1aFlattenQuality' in payload).toBe(false);
  });

  it('PDF/X-1a 평탄화 값이 범위를 벗어나면 저장을 거부한다', async () => {
    const onSubmit = vi.fn(async (_payload: unknown) => undefined);
    render(
      <OutputPresetDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => makePresetResponse())}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    fireEvent.change(screen.getByLabelText(/프리셋명/), { target: { value: '범위 오류' } });
    fireEvent.click(screen.getByRole('checkbox', { name: '인쇄 PDF' }));
    await pickOption('PDF 표준', 'PDF/X-1a:2001');
    await pickOption('ICC 프로파일', 'FOGRA39 (ISO Coated v2 ECI)');
    fireEvent.change(screen.getByLabelText('평탄화 해상도(DPI)'), { target: { value: '5000' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('평탄화');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('PDF/X-1a 빈 평탄화 입력은 null로 보낸다', () => {
    const result = buildOutputPresetPayload({
      ...baseForm(),
      enablePressPdf: true,
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.payload.pdfx1aFlattenDpi).toBeNull();
      expect(result.payload.pdfx1aFlattenQuality).toBeNull();
    }
  });

  it('비숫자·소수·음수 평탄화 입력은 영문 NaN 메시지 대신 한국어 범위 오류를 반환한다', () => {
    const invalidInputs = ['abc', '300px', '300.5', '-10'];
    for (const raw of invalidInputs) {
      const dpiRes = buildOutputPresetPayload({
        ...baseForm(),
        enablePressPdf: true,
        pdfStandard: 'PDFX1A',
        pdfx4OutputIntent: 'fogra39',
        pdfx1aFlattenDpi: raw,
      });
      expect(dpiRes.ok).toBe(false);
      if (!dpiRes.ok) {
        expect(dpiRes.message).toContain('평탄화 해상도는 72~2400(DPI) 사이여야 합니다.');
        expect(dpiRes.message).not.toContain('Invalid input');
        expect(dpiRes.message).not.toContain('NaN');
      }

      const qualityRes = buildOutputPresetPayload({
        ...baseForm(),
        enablePressPdf: true,
        pdfStandard: 'PDFX1A',
        pdfx4OutputIntent: 'fogra39',
        pdfx1aFlattenQuality: raw,
      });
      expect(qualityRes.ok).toBe(false);
      if (!qualityRes.ok) {
        expect(qualityRes.message).toContain('평탄화 품질은 0~100 사이여야 합니다.');
        expect(qualityRes.message).not.toContain('Invalid input');
        expect(qualityRes.message).not.toContain('NaN');
      }
    }
  });

  it('다이얼로그에서 소수·음수 평탄화 입력 시 한국어 인라인 오류(text-xs)를 표시한다', async () => {
    const cases: Array<{ value: string; label: string; errorId: string; expected: string }> = [
      {
        value: '300.5',
        label: '평탄화 해상도(DPI)',
        errorId: 'preset-pdfx1aFlattenDpi-error',
        expected: '평탄화 해상도는 72~2400(DPI) 사이여야 합니다.',
      },
      {
        value: '-10',
        label: '평탄화 품질(%)',
        errorId: 'preset-pdfx1aFlattenQuality-error',
        expected: '평탄화 품질은 0~100 사이여야 합니다.',
      },
    ];
    for (const c of cases) {
      const onSubmit = vi.fn(async () => undefined);
      render(
        <OutputPresetDialog
          open
          onOpenChange={vi.fn()}
          onSaved={vi.fn()}
          onLoadData={vi.fn(async () => makePresetResponse())}
          onSubmit={onSubmit}
          onDelete={vi.fn(async () => undefined)}
        />,
      );
      fireEvent.change(screen.getByLabelText(/프리셋명/), { target: { value: '형식 오류' } });
      fireEvent.click(screen.getByRole('checkbox', { name: '인쇄 PDF' }));
      await pickOption('PDF 표준', 'PDF/X-1a:2001');
      await pickOption('ICC 프로파일', 'FOGRA39 (ISO Coated v2 ECI)');
      fireEvent.change(screen.getByLabelText(c.label), { target: { value: c.value } });
      fireEvent.click(screen.getByRole('button', { name: '저장' }));
      await waitFor(() => {
        const el = document.getElementById(c.errorId);
        expect(el).not.toBeNull();
        expect(el?.textContent).toBe(c.expected);
        expect(el?.className).toContain('text-xs');
        expect(el?.className).toContain('text-destructive');
        expect(el?.textContent).not.toContain('NaN');
      });
      expect(onSubmit).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it('pdfx1aFlattenQuality가 0이면 입력란에 "0"으로 로드되고 제출 시 0을 유지하며 안내 문구가 정확하다', async () => {
    const fresh = makePresetResponse({
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      pdfx1aFlattenDpi: 300,
      pdfx1aFlattenQuality: 0,
    });
    const onSubmit = vi.fn(async (_payload: unknown) => undefined);
    render(
      <OutputPresetDialog
        open
        preset={fresh}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => fresh)}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect((screen.getByLabelText('평탄화 품질(%)') as HTMLInputElement).value).toBe('0');
    });
    const qualityHelper = screen.getByText('100이 벡터를 최대한 보존합니다. 0~100');
    expect(qualityHelper.className).toContain('text-xs');
    expect(screen.getByText('비워 두면 기본값 300을 사용합니다. 72~2400').className).toContain('text-xs');

    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      pdfStandard: 'PDFX1A',
      pdfx1aFlattenDpi: 300,
      pdfx1aFlattenQuality: 0,
    });
  });

  it('PDFX1A → PDFX4 → PDFX1A 전환 시 평탄화 값과 오류를 모두 초기화한다', async () => {
    const fresh = makePresetResponse({
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      pdfx1aFlattenDpi: 600,
      pdfx1aFlattenQuality: 90,
    });
    render(
      <OutputPresetDialog
        open
        preset={fresh}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => fresh)}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect((screen.getByLabelText('평탄화 해상도(DPI)') as HTMLInputElement).value).toBe('600');
      expect((screen.getByLabelText('평탄화 품질(%)') as HTMLInputElement).value).toBe('90');
    });

    fireEvent.change(screen.getByLabelText('평탄화 해상도(DPI)'), { target: { value: '5000' } });
    fireEvent.change(screen.getByLabelText('평탄화 품질(%)'), { target: { value: '101' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => {
      expect(document.getElementById('preset-pdfx1aFlattenDpi-error')).not.toBeNull();
      expect(document.getElementById('preset-pdfx1aFlattenQuality-error')).not.toBeNull();
    });

    await pickOption('PDF 표준', 'PDF/X-4');
    expect(screen.queryByLabelText('평탄화 해상도(DPI)')).toBeNull();
    expect(screen.queryByLabelText('평탄화 품질(%)')).toBeNull();

    await pickOption('PDF 표준', 'PDF/X-1a:2001');
    expect((screen.getByLabelText('평탄화 해상도(DPI)') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('평탄화 품질(%)') as HTMLInputElement).value).toBe('');
    expect(document.getElementById('preset-pdfx1aFlattenDpi-error')).toBeNull();
    expect(document.getElementById('preset-pdfx1aFlattenQuality-error')).toBeNull();
  });

  it('DTP-X1A-06: PDF/X-1a 버전 2003을 선택해 저장하고 수정 로드 시 저장값을 표시한다', async () => {
    const onSubmit = vi.fn(async (_payload: unknown) => undefined);
    render(
      <OutputPresetDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => makePresetResponse())}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    fireEvent.change(screen.getByLabelText(/프리셋명/), { target: { value: 'X1A 2003' } });
    fireEvent.click(screen.getByRole('checkbox', { name: '인쇄 PDF' }));
    await pickOption('PDF 표준', 'PDF/X-1a:2001');
    await pickOption('ICC 프로파일', 'FOGRA39 (ISO Coated v2 ECI)');
    expect(screen.getByRole('combobox', { name: 'PDF/X-1a 버전' }).textContent).toContain(
      'PDF/X-1a:2001',
    );
    await pickOption('PDF/X-1a 버전', 'PDF/X-1a:2003');
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      pdfx1aVersion: '2003',
    });

    cleanup();
    const onSubmit2 = vi.fn(async (_payload: unknown) => undefined);
    const fresh = makePresetResponse({
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'preserve',
      pdfx1aVersion: '2003',
    });
    render(
      <OutputPresetDialog
        open
        preset={fresh}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => fresh)}
        onSubmit={onSubmit2}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'PDF/X-1a 버전' }).textContent).toContain(
        'PDF/X-1a:2003',
      );
    });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(onSubmit2).toHaveBeenCalledTimes(1));
    expect(onSubmit2.mock.calls[0]?.[0]).toMatchObject({
      pdfStandard: 'PDFX1A',
      pdfx1aVersion: '2003',
    });
  });

  it('DTP-X1A-06: PDFX1A(2003) → PDFX4 → PDFX1A 전환 시 버전을 기본값 2001로 리셋하고 비-PDFX1A 페이로드에서 버전 키를 생략한다', async () => {
    const fresh = makePresetResponse({
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'preserve',
      pdfx1aVersion: '2003',
    });
    const onSubmit = vi.fn(async (_payload: unknown) => undefined);
    render(
      <OutputPresetDialog
        open
        preset={fresh}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => fresh)}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'PDF/X-1a 버전' }).textContent).toContain(
        'PDF/X-1a:2003',
      );
    });
    await pickOption('PDF 표준', 'PDF/X-4');
    expect(screen.queryByRole('combobox', { name: 'PDF/X-1a 버전' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const x4Payload = onSubmit.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(x4Payload.pdfStandard).toBe('PDFX4');
    expect('pdfx1aVersion' in x4Payload).toBe(false);

    cleanup();
    const onSubmit2 = vi.fn(async (_payload: unknown) => undefined);
    render(
      <OutputPresetDialog
        open
        preset={fresh}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => fresh)}
        onSubmit={onSubmit2}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'PDF/X-1a 버전' }).textContent).toContain(
        'PDF/X-1a:2003',
      );
    });
    await pickOption('PDF 표준', 'PDF/X-4');
    await pickOption('PDF 표준', 'PDF/X-1a:2001');
    expect(screen.getByRole('combobox', { name: 'PDF/X-1a 버전' }).textContent).toContain(
      'PDF/X-1a:2001',
    );
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(onSubmit2).toHaveBeenCalledTimes(1));
    expect(onSubmit2.mock.calls[0]?.[0]).toMatchObject({
      pdfStandard: 'PDFX1A',
      pdfx1aVersion: '2001',
    });
  });

  it('행 전환 및 undefined 평탄화 필드 로드 시 깨끗하게 초기화하고 "undefined"를 렌더링하지 않는다', async () => {
    const rowX1aValues = makePresetResponse({
      uid: '11111111-1111-4111-8111-111111111111',
      pdfStandard: 'PDFX1A',
      pdfx1aFlattenDpi: 600,
      pdfx1aFlattenQuality: 90,
    });
    const rowX1aNull = makePresetResponse({
      uid: '22222222-2222-4222-8222-222222222222',
      pdfStandard: 'PDFX1A',
      pdfx1aFlattenDpi: null,
      pdfx1aFlattenQuality: null,
    });
    const rowX1aUndefined = makePresetResponse({
      uid: '33333333-3333-4333-8333-333333333333',
      pdfStandard: 'PDFX1A',
      pdfx1aFlattenDpi: undefined as unknown as number | null,
      pdfx1aFlattenQuality: undefined as unknown as number | null,
    });
    const rowX4 = makePresetResponse({
      uid: '44444444-4444-4444-8444-444444444444',
      pdfStandard: 'PDFX4',
    });
    const rowNone = makePresetResponse({
      uid: '55555555-5555-4555-8555-555555555555',
      pdfStandard: 'NONE',
      pdfx4OutputIntent: null,
      spotColorPolicy: 'convert-to-process',
    });
    const map = new Map<string, OutputPresetResponse>([
      [rowX1aValues.uid, rowX1aValues],
      [rowX1aNull.uid, rowX1aNull],
      [rowX1aUndefined.uid, rowX1aUndefined],
      [rowX4.uid, rowX4],
      [rowNone.uid, rowNone],
    ]);
    const onLoadData = vi.fn(async (uid: string) => map.get(uid) as OutputPresetResponse);

    const { rerender } = render(
      <OutputPresetDialog
        open
        preset={rowX1aValues}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={onLoadData}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect((screen.getByLabelText('평탄화 해상도(DPI)') as HTMLInputElement).value).toBe('600');
      expect((screen.getByLabelText('평탄화 품질(%)') as HTMLInputElement).value).toBe('90');
    });

    rerender(
      <OutputPresetDialog
        open
        preset={rowX1aNull}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={onLoadData}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect((screen.getByLabelText('평탄화 해상도(DPI)') as HTMLInputElement).value).toBe('');
      expect((screen.getByLabelText('평탄화 품질(%)') as HTMLInputElement).value).toBe('');
    });

    rerender(
      <OutputPresetDialog
        open
        preset={rowX1aUndefined}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={onLoadData}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      const dpiVal = (screen.getByLabelText('평탄화 해상도(DPI)') as HTMLInputElement).value;
      const qualityVal = (screen.getByLabelText('평탄화 품질(%)') as HTMLInputElement).value;
      expect(dpiVal).toBe('');
      expect(qualityVal).toBe('');
      expect(dpiVal).not.toBe('undefined');
      expect(qualityVal).not.toBe('undefined');
    });

    rerender(
      <OutputPresetDialog
        open
        preset={rowX4}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={onLoadData}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'PDF 표준' }).textContent).toContain('PDF/X-4');
      expect(screen.queryByLabelText('평탄화 해상도(DPI)')).toBeNull();
    });

    rerender(
      <OutputPresetDialog
        open
        preset={rowNone}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={onLoadData}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'PDF 표준' }).textContent).toContain('없음');
      expect(screen.queryByLabelText('평탄화 해상도(DPI)')).toBeNull();
    });
  });
});
