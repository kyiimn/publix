import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { CreateOutputInfoRequest, OutputInfoResponse } from '@publix/cts-dto';

const { toastAdd } = vi.hoisted(() => ({ toastAdd: vi.fn() }));

vi.mock('@publix/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@publix/ui')>();
  return {
    ...actual,
    toast: { add: toastAdd },
  };
});

import { OutputInfoDialog, parseFlattenInt } from './output-info-dialog';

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

const baseResponse: OutputInfoResponse = {
  uid: 'out-1',
  companyUid: 'comp-1',
  name: '기본 출력',
  enablePdf: false,
  enablePressPdf: true,
  enableTiff: false,
  enableCropMarks: false,
  enableBleedMarks: false,
  pdfTarget: null,
  pressPdfTarget: { type: 'LOCAL', filename: '%M_%P', ftp_port: 21 },
  tiffTarget: null,
  pdfStandard: 'PDFX4',
  pdfx4OutputIntent: 'fogra39',
  spotColorPolicy: 'convert-to-process',
  pdfx1aFlattenDpi: null,
  pdfx1aFlattenQuality: null,
  createdAt: '2026-12-24T00:00:00.000Z',
  updatedAt: '2026-12-24T00:00:00.000Z',
};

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

describe('OutputInfoDialog — PDF/X-4 설정 UI', () => {
  it('이전 PDF/X-4 설정을 조회해 PDF 표준·ICC 프로파일 라벨을 표시한다', async () => {
    const onLoadData = vi.fn(async () => baseResponse);
    render(
      <OutputInfoDialog
        open
        outputInfo={baseResponse}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={onLoadData}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'PDF 표준' }).textContent).toContain('PDF/X-4');
      expect(screen.getByRole('combobox', { name: 'ICC 프로파일' }).textContent).toContain('FOGRA39 (ISO Coated v2 ECI)');
    });
    expect(onLoadData).toHaveBeenCalledWith('out-1');
  });

  it('PDF/X-4와 ICC 프로파일을 선택해 저장한다', async () => {
    const onSubmit = vi.fn(async (_data: CreateOutputInfoRequest) => undefined);
    render(
      <OutputInfoDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn()}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    fireEvent.change(screen.getByLabelText(/이름/), { target: { value: '신문 출력' } });
    fireEvent.click(screen.getByRole('checkbox', { name: '인쇄용 PDF' }));
    await pickOption('PDF 표준', 'PDF/X-4');
    await pickOption('ICC 프로파일', 'FOGRA39 (ISO Coated v2 ECI)');
    toastAdd.mockClear();
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
    expect(toastAdd).not.toHaveBeenCalled();
    const submitted = onSubmit.mock.calls[0]?.[0] as CreateOutputInfoRequest;
    expect(submitted.name).toBe('신문 출력');
    expect(submitted.enablePressPdf).toBe(true);
    expect(submitted.pdfStandard).toBe('PDFX4');
    expect(submitted.pdfx4OutputIntent).toBe('fogra39');
  });

  it('enablePressPdf 해제 시 PDF 표준 NONE과 ICC 프로파일 null로 초기화한다', async () => {
    const onSubmit = vi.fn(async (_data: CreateOutputInfoRequest) => undefined);
    render(
      <OutputInfoDialog
        open
        outputInfo={baseResponse}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => baseResponse)}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'PDF 표준' }).textContent).toContain('PDF/X-4');
    });
    fireEvent.click(screen.getByRole('checkbox', { name: '인쇄용 PDF' }));
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
    const submitted = onSubmit.mock.calls[0]?.[0] as CreateOutputInfoRequest;
    expect(submitted.enablePressPdf).toBe(false);
    expect(submitted.pdfStandard).toBe('NONE');
    expect(submitted.pdfx4OutputIntent).toBeNull();
  });

  it('enableTiff 활성화 시 PDF 표준 NONE과 ICC 프로파일 null로 초기화한다', async () => {
    const onSubmit = vi.fn(async (_data: CreateOutputInfoRequest) => undefined);
    render(
      <OutputInfoDialog
        open
        outputInfo={baseResponse}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => baseResponse)}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'PDF 표준' }).textContent).toContain('PDF/X-4');
    });
    fireEvent.click(screen.getByRole('checkbox', { name: 'TIFF' }));
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
    const submitted = onSubmit.mock.calls[0]?.[0] as CreateOutputInfoRequest;
    expect(submitted.enableTiff).toBe(true);
    expect(submitted.enablePressPdf).toBe(false);
    expect(submitted.pdfStandard).toBe('NONE');
    expect(submitted.pdfx4OutputIntent).toBeNull();
  });

  it('서버 오류를 폼에서 표시한다', async () => {
    const onSubmit = vi.fn(async () => {
      throw new Error('서버 오류가 발생했습니다.');
    });
    render(
      <OutputInfoDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn()}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    fireEvent.change(screen.getByLabelText(/이름/), { target: { value: '출력' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => {
      expect(screen.getByText('서버 오류가 발생했습니다.')).toBeTruthy();
    });
  });

  it('PDF/X-4 선택 후 ICC 프로파일 없이 제출하면 인라인 오류를 표시한다', async () => {
    const onSubmit = vi.fn(async (_data: CreateOutputInfoRequest) => undefined);
    render(
      <OutputInfoDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn()}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    fireEvent.change(screen.getByLabelText(/이름/), { target: { value: '의도 누락' } });
    fireEvent.click(screen.getByRole('checkbox', { name: '인쇄용 PDF' }));
    await pickOption('PDF 표준', 'PDF/X-4');
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => {
      expect(screen.getByText('PDF/X-4를 사용하려면 유효한 ICC 프로파일을 선택해야 합니다.')).toBeTruthy();
    });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('알 수 없는 저장된 ICC 프로파일이 로드되면 경고 Alert를 표시하고 재선택 전 저장 시에도 경고를 유지한다', async () => {
    const unknownResponse = {
      ...baseResponse,
      pdfx4OutputIntent: 'legacy-unknown',
    };
    const onSubmit = vi.fn(async () => undefined);
    render(
      <OutputInfoDialog
        open
        outputInfo={unknownResponse}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => unknownResponse)}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('legacy-unknown');

    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => {
      expect(screen.getByText('PDF/X-4를 사용하려면 유효한 ICC 프로파일을 선택해야 합니다.')).toBeTruthy();
    });
    expect((await screen.findByRole('alert')).textContent).toContain('legacy-unknown');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('PDF/X-4에서 없음(NONE)으로 되돌리면 ICC 프로파일을 null로 초기화한다', async () => {
    const onSubmit = vi.fn(async (_data: CreateOutputInfoRequest) => undefined);
    render(
      <OutputInfoDialog
        open
        outputInfo={baseResponse}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => baseResponse)}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'PDF 표준' }).textContent).toContain('PDF/X-4');
    });
    await pickOption('PDF 표준', '없음');
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
    const submitted = onSubmit.mock.calls[0]?.[0] as CreateOutputInfoRequest;
    expect(submitted.pdfStandard).toBe('NONE');
    expect(submitted.pdfx4OutputIntent).toBeNull();
  });

  it('enablePressPdf가 꺼져 있으면 PDF 표준과 ICC 프로파일 선택이 비활성화된다', () => {
    render(
      <OutputInfoDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn()}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    expect(screen.getByRole('combobox', { name: 'PDF 표준' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('combobox', { name: 'ICC 프로파일' }).hasAttribute('disabled')).toBe(true);
  });

  it('전송 대상 검증 실패 시 대상 섹션 인라인 오류와 요약 Alert를 표시한다', async () => {
    const onSubmit = vi.fn(async (_data: CreateOutputInfoRequest) => undefined);
    render(
      <OutputInfoDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn()}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    fireEvent.change(screen.getByLabelText(/이름/), { target: { value: '대상 오류' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'PDF' }));
    const filenameInput = screen.getByLabelText(/파일명 규칙/);
    fireEvent.change(filenameInput, { target: { value: 'a' } });
    fireEvent.change(filenameInput, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('전송 대상 설정에 오류가 있습니다');
    expect(screen.getByText(/파일명을 입력하세요\./)).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('로딩 중 저장 버튼이 비활성화되고 제출 중 취소 버튼이 비활성화된다', async () => {
    let resolveLoad: ((value: OutputInfoResponse) => void) | undefined;
    const onLoadData = vi.fn(() => new Promise<OutputInfoResponse>((resolve) => {
      resolveLoad = resolve;
    }));
    const { rerender } = render(
      <OutputInfoDialog
        open
        outputInfo={baseResponse}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={onLoadData}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    expect(screen.getByRole('button', { name: '저장' }).hasAttribute('disabled')).toBe(true);
    resolveLoad?.(baseResponse);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '저장' }).hasAttribute('disabled')).toBe(false);
    });

    let resolveSubmit: (() => void) | undefined;
    const onSubmit = vi.fn(() => new Promise<void>((resolve) => {
      resolveSubmit = resolve;
    }));
    rerender(
      <OutputInfoDialog
        open
        outputInfo={baseResponse}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={onLoadData}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '취소' }).hasAttribute('disabled')).toBe(true);
      expect((screen.getByLabelText(/이름/) as HTMLInputElement).matches(':disabled')).toBe(true);
    });
    resolveSubmit?.();
    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
  });

  it('NONE 상태의 더러운 pdfx4OutputIntent를 폼에 로드하지 않고 undefined 의도는 경고를 띄우지 않는다', async () => {
    const dirtyNone: OutputInfoResponse = {
      ...baseResponse,
      pdfStandard: 'NONE',
      pdfx4OutputIntent: 'fogra39',
    };
    const onSubmit = vi.fn(async (_data: CreateOutputInfoRequest) => undefined);
    const { rerender } = render(
      <OutputInfoDialog
        open
        outputInfo={dirtyNone}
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
    expect(onSubmit.mock.calls[0]?.[0]?.pdfx4OutputIntent).toBeNull();

    const undefinedIntent = {
      ...baseResponse,
      uid: 'out-2',
      pdfStandard: 'PDFX4' as const,
      pdfx4OutputIntent: undefined as unknown as OutputInfoResponse['pdfx4OutputIntent'],
    };
    rerender(
      <OutputInfoDialog
        open
        outputInfo={undefinedIntent}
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

  it('FTP 포트를 비운 채 제출하면 이전 값으로 조용히 제출되지 않고 검증 오류를 표시한다', async () => {
    const onSubmit = vi.fn(async () => undefined);
    render(
      <OutputInfoDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn()}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    fireEvent.change(screen.getByLabelText(/이름/), { target: { value: 'FTP 테스트' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'PDF' }));
    await pickOption('전송 유형', 'FTP');
    fireEvent.change(screen.getByLabelText(/파일명 규칙/), { target: { value: '%M_%P' } });
    fireEvent.change(screen.getByLabelText('FTP 호스트'), { target: { value: 'ftp.example.com' } });
    const portInput = screen.getByLabelText('포트') as HTMLInputElement;
    fireEvent.change(portInput, { target: { value: '' } });
    expect(portInput.value).toBe('');
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('전송 대상 설정에 오류가 있습니다');
    expect(portInput.getAttribute('aria-invalid')).toBe('true');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('FTP 포트를 비운 뒤 LOCAL→FTP로 전환하면 포트를 21로 초기화한다', async () => {
    render(
      <OutputInfoDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn()}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    fireEvent.click(screen.getByRole('checkbox', { name: 'PDF' }));
    await pickOption('전송 유형', 'FTP');
    const portInput = screen.getByLabelText('포트') as HTMLInputElement;
    fireEvent.change(portInput, { target: { value: '' } });
    expect(portInput.value).toBe('');
    await pickOption('전송 유형', '로컬');
    await pickOption('전송 유형', 'FTP');
    expect((screen.getByLabelText('포트') as HTMLInputElement).value).toBe('21');
  });

  it('비활성화된 전송 대상에 검증 오류가 있으면 대상 이름과 안내를 Alert로 표시한다', async () => {
    const badHiddenTarget: OutputInfoResponse = {
      ...baseResponse,
      enablePdf: false,
      pdfTarget: { type: 'LOCAL', filename: '', ftp_port: 21 },
    };
    const onSubmit = vi.fn(async () => undefined);
    render(
      <OutputInfoDialog
        open
        outputInfo={badHiddenTarget}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => badHiddenTarget)}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect((screen.getByLabelText(/이름/) as HTMLInputElement).value).toBe('기본 출력');
    });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('PDF');
    expect(alert.textContent).toContain('비활성화');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('onLoadData 실패 시 이전 레코드 데이터를 비우고 저장/삭제 버튼을 비활성화한다', async () => {
    const onSubmit = vi.fn(async () => undefined);
    const recordA: OutputInfoResponse = { ...baseResponse, uid: 'out-a', name: '레코드 A' };
    const recordB: OutputInfoResponse = { ...baseResponse, uid: 'out-b', name: '레코드 B' };
    const onLoadData = vi.fn(async (uid: string) => {
      if (uid === recordA.uid) return recordA;
      throw new Error('불러오기 실패');
    });
    const { rerender } = render(
      <OutputInfoDialog
        open
        outputInfo={recordA}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={onLoadData}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect((screen.getByLabelText(/이름/) as HTMLInputElement).value).toBe('레코드 A');
    });

    rerender(
      <OutputInfoDialog
        open
        outputInfo={recordB}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={onLoadData}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('불러오기 실패');
    expect((screen.getByLabelText(/이름/) as HTMLInputElement).value).toBe('');
    expect(screen.getByRole('button', { name: '저장' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: '삭제' }).hasAttribute('disabled')).toBe(true);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('알 수 없는 ICC 프로파일 경고 Alert는 NONE 전환·인쇄용 PDF 해제·TIFF 활성화·유효 ICC 프로파일 선택 시 지워진다', async () => {
    const unknownResponse = { ...baseResponse, pdfx4OutputIntent: 'legacy-unknown' };
    render(
      <OutputInfoDialog
        open
        outputInfo={unknownResponse}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => unknownResponse)}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await screen.findByRole('alert');
    await pickOption('PDF 표준', '없음');
    expect(screen.queryByRole('alert')).toBeNull();

    cleanup();
    render(
      <OutputInfoDialog
        open
        outputInfo={unknownResponse}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => unknownResponse)}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('checkbox', { name: '인쇄용 PDF' }));
    expect(screen.queryByRole('alert')).toBeNull();

    cleanup();
    render(
      <OutputInfoDialog
        open
        outputInfo={unknownResponse}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => unknownResponse)}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('checkbox', { name: 'TIFF' }));
    expect(screen.queryByRole('alert')).toBeNull();

    cleanup();
    render(
      <OutputInfoDialog
        open
        outputInfo={{ ...unknownResponse, uid: 'out-valid-pick' }}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => ({ ...unknownResponse, uid: 'out-valid-pick' }))}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await screen.findByRole('alert');
    await pickOption('ICC 프로파일', 'FOGRA39 (ISO Coated v2 ECI)');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('부모 리렌더로 onLoadData 참조가 바뀌어도 미저장 폼 편집을 유지하고 ASCII idPrefix를 사용한다', async () => {
    const onLoadData1 = vi.fn(async () => baseResponse);
    const { rerender } = render(
      <OutputInfoDialog
        open
        outputInfo={baseResponse}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={onLoadData1}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect((screen.getByLabelText(/이름/) as HTMLInputElement).value).toBe('기본 출력');
    });
    expect(document.getElementById('press-pdf-filename')).not.toBeNull();
    fireEvent.change(screen.getByLabelText(/이름/), { target: { value: '편집 중 이름' } });

    const onLoadData2 = vi.fn(async () => baseResponse);
    rerender(
      <OutputInfoDialog
        open
        outputInfo={{ ...baseResponse }}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={onLoadData2}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    expect((screen.getByLabelText(/이름/) as HTMLInputElement).value).toBe('편집 중 이름');
    expect(onLoadData1).toHaveBeenCalledTimes(1);
    expect(onLoadData2).not.toHaveBeenCalled();
  });

  it('제출 시 name/filename/ftp_host를 trim하고 FTP→LOCAL 전환 시 UI 포트를 유지하되 LOCAL 제출 포트는 21로 보낸다', async () => {
    const onSubmit = vi.fn(async (_data: CreateOutputInfoRequest) => undefined);
    render(
      <OutputInfoDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn()}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    fireEvent.change(screen.getByLabelText(/이름/), { target: { value: '  트림 출력  ' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'PDF' }));
    await pickOption('전송 유형', 'FTP');
    fireEvent.change(screen.getByLabelText(/파일명 규칙/), { target: { value: '  %M_%P  ' } });
    fireEvent.change(screen.getByLabelText('FTP 호스트'), { target: { value: '  ftp.example.com  ' } });
    fireEvent.change(screen.getByLabelText('포트'), { target: { value: '2121' } });
    await pickOption('전송 유형', '로컬');
    await pickOption('전송 유형', 'FTP');
    expect((screen.getByLabelText('포트') as HTMLInputElement).value).toBe('2121');
    await pickOption('전송 유형', '로컬');
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const submitted = onSubmit.mock.calls[0]?.[0] as CreateOutputInfoRequest;
    expect(submitted.name).toBe('트림 출력');
    expect(submitted.pdfTarget).toMatchObject({
      type: 'LOCAL',
      filename: '%M_%P',
      ftp_port: 21,
    });
  });

  it('인쇄용 PDF와 TIFF가 동시에 활성화된 레코드 제출 시 enableTiff 오류를 Alert와 인라인으로 표시한다', async () => {
    const conflicting: OutputInfoResponse = {
      ...baseResponse,
      enablePressPdf: true,
      enableTiff: true,
      pdfStandard: 'NONE',
      pdfx4OutputIntent: null,
    };
    const onSubmit = vi.fn(async () => undefined);
    render(
      <OutputInfoDialog
        open
        outputInfo={conflicting}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => conflicting)}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect((screen.getByLabelText(/이름/) as HTMLInputElement).value).toBe('기본 출력');
    });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('동시에');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('삭제 실패 시 Alert를 표시하고 다이얼로그 닫기 후 재오픈 시 삭제 확인창이 닫힌 상태다', async () => {
    const onDelete = vi.fn(async () => {
      throw new Error('삭제 실패 오류');
    });
    const { rerender } = render(
      <OutputInfoDialog
        open
        outputInfo={baseResponse}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => baseResponse)}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={onDelete}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '삭제' }).hasAttribute('disabled')).toBe(false);
    });
    fireEvent.click(screen.getByRole('button', { name: '삭제' }));
    const buttons = await screen.findAllByRole('button', { name: '삭제' });
    fireEvent.click(buttons[buttons.length - 1] as HTMLElement);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('삭제 실패 오류');

    fireEvent.click(screen.getByRole('button', { name: '삭제' }));
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    rerender(
      <OutputInfoDialog
        open={false}
        outputInfo={baseResponse}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => baseResponse)}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={onDelete}
      />,
    );
    rerender(
      <OutputInfoDialog
        open
        outputInfo={baseResponse}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => baseResponse)}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={onDelete}
      />,
    );
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });
  });
});

describe('OutputInfoDialog — PDF/X-1a 설정 UI', () => {
  const pdfx1aResponse: OutputInfoResponse = {
    ...baseResponse,
    pdfStandard: 'PDFX1A',
    pdfx4OutputIntent: 'fogra39',
    pdfx1aFlattenDpi: 300,
    pdfx1aFlattenQuality: 100,
  };

  it('PDF/X-1a 레코드를 로드하면 평탄화 해상도·품질 입력을 표시하고 값을 채운다', async () => {
    render(
      <OutputInfoDialog
        open
        outputInfo={pdfx1aResponse}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => pdfx1aResponse)}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'PDF 표준' }).textContent).toContain('PDF/X-1a:2001');
    });
    expect((screen.getByLabelText('평탄화 해상도(DPI)') as HTMLInputElement).value).toBe('300');
    expect((screen.getByLabelText('평탄화 품질(%)') as HTMLInputElement).value).toBe('100');
  });

  it('X1A-F03: PDF/X-1a ICC 프로파일 선택에는 CMYK 프리셋만 노출된다', async () => {
    render(
      <OutputInfoDialog
        open
        outputInfo={pdfx1aResponse}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => pdfx1aResponse)}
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
    expect(screen.getByRole('option', { name: 'WAN-IFRA Newspaper 26v5 (신문 냉형)' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Japan Color 2001 Coated' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: /Grayscale/ })).toBeNull();
    expect(screen.queryByRole('option', { name: /sRGB/ })).toBeNull();
  });

  it('X1A-F03: PDF/X-4에서 Gray/RGB 프리셋을 고른 뒤 PDF/X-1a로 전환하면 ICC 선택을 초기화한다', async () => {
    render(
      <OutputInfoDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn()}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    fireEvent.change(screen.getByLabelText(/이름/), { target: { value: '전환 테스트' } });
    fireEvent.click(screen.getByRole('checkbox', { name: '인쇄용 PDF' }));
    await pickOption('PDF 표준', 'PDF/X-4');
    await pickOption('ICC 프로파일', 'sRGB IEC61966-2.1');
    await pickOption('PDF 표준', 'PDF/X-1a:2001');
    expect(screen.getByRole('combobox', { name: 'ICC 프로파일' }).textContent).toContain('ICC 프로파일을 선택하세요');
  });

  it('PDF/X-4 레코드에서는 평탄화 입력을 표시하지 않는다', async () => {
    render(
      <OutputInfoDialog
        open
        outputInfo={baseResponse}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => baseResponse)}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'PDF 표준' }).textContent).toContain('PDF/X-4');
    });
    expect(screen.queryByLabelText('평탄화 해상도(DPI)')).toBeNull();
    expect(screen.queryByLabelText('평탄화 품질(%)')).toBeNull();
  });

  it('PDF/X-1a 선택 시 해상도·품질을 저장하고 빈 값은 null로 보낸다', async () => {
    const onSubmit = vi.fn(async (_data: CreateOutputInfoRequest) => undefined);
    render(
      <OutputInfoDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn()}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    fireEvent.change(screen.getByLabelText(/이름/), { target: { value: 'X1A 출력' } });
    fireEvent.click(screen.getByRole('checkbox', { name: '인쇄용 PDF' }));
    await pickOption('PDF 표준', 'PDF/X-1a:2001');
    await pickOption('ICC 프로파일', 'FOGRA39 (ISO Coated v2 ECI)');
    fireEvent.change(screen.getByLabelText('평탄화 해상도(DPI)'), { target: { value: '150' } });
    fireEvent.change(screen.getByLabelText('평탄화 품질(%)'), { target: { value: '80' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const submitted = onSubmit.mock.calls[0]?.[0] as CreateOutputInfoRequest;
    expect(submitted.pdfStandard).toBe('PDFX1A');
    expect(submitted.pdfx4OutputIntent).toBe('fogra39');
    expect(submitted.pdfx1aFlattenDpi).toBe(150);
    expect(submitted.pdfx1aFlattenQuality).toBe(80);
  });

  it('PDF/X-1a에서 해상도·품질을 비우면 null을 제출한다', async () => {
    const onSubmit = vi.fn(async (_data: CreateOutputInfoRequest) => undefined);
    render(
      <OutputInfoDialog
        open
        outputInfo={pdfx1aResponse}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => pdfx1aResponse)}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect((screen.getByLabelText('평탄화 해상도(DPI)') as HTMLInputElement).value).toBe('300');
    });
    fireEvent.change(screen.getByLabelText('평탄화 해상도(DPI)'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('평탄화 품질(%)'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const submitted = onSubmit.mock.calls[0]?.[0] as CreateOutputInfoRequest;
    expect(submitted.pdfx1aFlattenDpi).toBeNull();
    expect(submitted.pdfx1aFlattenQuality).toBeNull();
  });

  it('PDF/X-1a에서 범위 밖 해상도·품질 입력 시 인라인 오류를 표시한다', async () => {
    const onSubmit = vi.fn(async () => undefined);
    render(
      <OutputInfoDialog
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn()}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    fireEvent.change(screen.getByLabelText(/이름/), { target: { value: '범위 오류' } });
    fireEvent.click(screen.getByRole('checkbox', { name: '인쇄용 PDF' }));
    await pickOption('PDF 표준', 'PDF/X-1a:2001');
    await pickOption('ICC 프로파일', 'FOGRA39 (ISO Coated v2 ECI)');
    fireEvent.change(screen.getByLabelText('평탄화 해상도(DPI)'), { target: { value: '5000' } });
    fireEvent.change(screen.getByLabelText('평탄화 품질(%)'), { target: { value: '101' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => {
      expect(screen.getByText(/평탄화 해상도는 72~2400\(DPI\) 사이여야 합니다\./)).toBeTruthy();
      expect(screen.getByText(/평탄화 품질은 0~100 사이여야 합니다\./)).toBeTruthy();
    });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('PDF/X-1a 레코드를 NONE·press 해제·TIFF 활성화로 초기화하면 평탄화 값을 null로 보낸다', async () => {
    const runReset = async (trigger: () => Promise<void> | void): Promise<CreateOutputInfoRequest> => {
      const onSubmit = vi.fn(async (_data: CreateOutputInfoRequest) => undefined);
      render(
        <OutputInfoDialog
          open
          outputInfo={pdfx1aResponse}
          onOpenChange={vi.fn()}
          onSaved={vi.fn()}
          onLoadData={vi.fn(async () => pdfx1aResponse)}
          onSubmit={onSubmit}
          onDelete={vi.fn(async () => undefined)}
        />,
      );
      await waitFor(() => {
        expect(screen.getByRole('combobox', { name: 'PDF 표준' }).textContent).toContain('PDF/X-1a:2001');
      });
      await trigger();
      fireEvent.click(screen.getByRole('button', { name: '저장' }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      const submitted = onSubmit.mock.calls[0]?.[0] as CreateOutputInfoRequest;
      cleanup();
      return submitted;
    };

    const noneSubmit = await runReset(async () => {
      await pickOption('PDF 표준', '없음');
    });
    expect(noneSubmit.pdfStandard).toBe('NONE');
    expect(noneSubmit.pdfx4OutputIntent).toBeNull();
    expect(noneSubmit.pdfx1aFlattenDpi).toBeNull();
    expect(noneSubmit.pdfx1aFlattenQuality).toBeNull();

    const pressOffSubmit = await runReset(() => {
      fireEvent.click(screen.getByRole('checkbox', { name: '인쇄용 PDF' }));
    });
    expect(pressOffSubmit.pdfStandard).toBe('NONE');
    expect(pressOffSubmit.pdfx1aFlattenDpi).toBeNull();
    expect(pressOffSubmit.pdfx1aFlattenQuality).toBeNull();

    const tiffOnSubmit = await runReset(() => {
      fireEvent.click(screen.getByRole('checkbox', { name: 'TIFF' }));
    });
    expect(tiffOnSubmit.pdfStandard).toBe('NONE');
    expect(tiffOnSubmit.pdfx1aFlattenDpi).toBeNull();
    expect(tiffOnSubmit.pdfx1aFlattenQuality).toBeNull();
  });

  it('parseFlattenInt는 빈 문자열만 null, 음이 아닌 정수만 숫자로, 나머지는 NaN으로 파싱한다', () => {
    expect(parseFlattenInt('')).toBeNull();
    expect(parseFlattenInt('   ')).toBeNull();
    expect(parseFlattenInt('0')).toBe(0);
    expect(parseFlattenInt('150')).toBe(150);
    expect(Number.isNaN(parseFlattenInt('abc'))).toBe(true);
    expect(Number.isNaN(parseFlattenInt('300px'))).toBe(true);
    expect(Number.isNaN(parseFlattenInt('300.5'))).toBe(true);
    expect(Number.isNaN(parseFlattenInt('-10'))).toBe(true);
  });

  it('소수·음수 평탄화 입력은 null로 조용히 치환하지 않고 한국어 인라인 오류(text-xs)를 표시한다', async () => {
    const cases: Array<{ value: string; label: string; errorId: string; expected: string }> = [
      {
        value: '300.5',
        label: '평탄화 해상도(DPI)',
        errorId: 'pdfx1aFlattenDpi-error',
        expected: '평탄화 해상도는 72~2400(DPI) 사이여야 합니다.',
      },
      {
        value: '-10',
        label: '평탄화 해상도(DPI)',
        errorId: 'pdfx1aFlattenDpi-error',
        expected: '평탄화 해상도는 72~2400(DPI) 사이여야 합니다.',
      },
      {
        value: '50.5',
        label: '평탄화 품질(%)',
        errorId: 'pdfx1aFlattenQuality-error',
        expected: '평탄화 품질은 0~100 사이여야 합니다.',
      },
      {
        value: '-10',
        label: '평탄화 품질(%)',
        errorId: 'pdfx1aFlattenQuality-error',
        expected: '평탄화 품질은 0~100 사이여야 합니다.',
      },
    ];

    for (const c of cases) {
      const onSubmit = vi.fn(async () => undefined);
      render(
        <OutputInfoDialog
          open
          onOpenChange={vi.fn()}
          onSaved={vi.fn()}
          onLoadData={vi.fn()}
          onSubmit={onSubmit}
          onDelete={vi.fn(async () => undefined)}
        />,
      );
      fireEvent.change(screen.getByLabelText(/이름/), { target: { value: '잘못된 평탄화' } });
      fireEvent.click(screen.getByRole('checkbox', { name: '인쇄용 PDF' }));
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
      });
      expect(onSubmit).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it('pdfx1aFlattenQuality가 0이면 입력란에 "0"으로 로드되고 제출 시 0을 유지한다', async () => {
    const zeroQuality: OutputInfoResponse = {
      ...pdfx1aResponse,
      pdfx1aFlattenDpi: 300,
      pdfx1aFlattenQuality: 0,
    };
    const onSubmit = vi.fn(async (_data: CreateOutputInfoRequest) => undefined);
    render(
      <OutputInfoDialog
        open
        outputInfo={zeroQuality}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => zeroQuality)}
        onSubmit={onSubmit}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect((screen.getByLabelText('평탄화 품질(%)') as HTMLInputElement).value).toBe('0');
    });
    expect(screen.getByText('100이 벡터를 최대한 보존합니다. 0~100')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const submitted = onSubmit.mock.calls[0]?.[0] as CreateOutputInfoRequest;
    expect(submitted.pdfx1aFlattenQuality).toBe(0);
    expect(submitted.pdfx1aFlattenDpi).toBe(300);
  });

  it('PDFX1A → PDFX4 전환 시 평탄화 값과 오류를 비우고 다시 PDFX1A로 돌아와도 남아 있지 않다', async () => {
    render(
      <OutputInfoDialog
        open
        outputInfo={pdfx1aResponse}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => pdfx1aResponse)}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => {
      expect((screen.getByLabelText('평탄화 해상도(DPI)') as HTMLInputElement).value).toBe('300');
    });
    fireEvent.change(screen.getByLabelText('평탄화 해상도(DPI)'), { target: { value: '5000' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => {
      expect(document.getElementById('pdfx1aFlattenDpi-error')).not.toBeNull();
    });

    await pickOption('PDF 표준', 'PDF/X-4');
    expect(screen.queryByLabelText('평탄화 해상도(DPI)')).toBeNull();
    expect(document.getElementById('pdfx1aFlattenDpi-error')).toBeNull();

    await pickOption('PDF 표준', 'PDF/X-1a:2001');
    expect((screen.getByLabelText('평탄화 해상도(DPI)') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('평탄화 품질(%)') as HTMLInputElement).value).toBe('');
    expect(document.getElementById('pdfx1aFlattenDpi-error')).toBeNull();
  });

  it('행 전환(PDFX1A(600/90) → PDFX1A(null/null) → PDFX4 → NONE) 시 폼 상태가 깨끗하게 초기화된다', async () => {
    const rowX1aValues: OutputInfoResponse = {
      ...pdfx1aResponse,
      uid: 'row-x1a-val',
      pdfx1aFlattenDpi: 600,
      pdfx1aFlattenQuality: 90,
    };
    const rowX1aNull: OutputInfoResponse = {
      ...pdfx1aResponse,
      uid: 'row-x1a-null',
      pdfx1aFlattenDpi: null,
      pdfx1aFlattenQuality: null,
    };
    const rowX4: OutputInfoResponse = {
      ...baseResponse,
      uid: 'row-x4',
      pdfStandard: 'PDFX4',
    };
    const rowNone: OutputInfoResponse = {
      ...baseResponse,
      uid: 'row-none',
      pdfStandard: 'NONE',
      pdfx4OutputIntent: null,
    };
    const map = new Map<string, OutputInfoResponse>([
      [rowX1aValues.uid, rowX1aValues],
      [rowX1aNull.uid, rowX1aNull],
      [rowX4.uid, rowX4],
      [rowNone.uid, rowNone],
    ]);
    const onLoadData = vi.fn(async (uid: string) => map.get(uid) as OutputInfoResponse);

    const { rerender } = render(
      <OutputInfoDialog
        open
        outputInfo={rowX1aValues}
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
      <OutputInfoDialog
        open
        outputInfo={rowX1aNull}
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
      <OutputInfoDialog
        open
        outputInfo={rowX4}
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
      <OutputInfoDialog
        open
        outputInfo={rowNone}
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

  it('PDFX1A 행에 알 수 없는 ICC 프로파일이 있으면 "알 수 없는 ICC 프로파일" 경고를 표시한다', async () => {
    const unknownX1a: OutputInfoResponse = {
      ...pdfx1aResponse,
      pdfx4OutputIntent: 'legacy-x1a-icc',
    };
    render(
      <OutputInfoDialog
        open
        outputInfo={unknownX1a}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
        onLoadData={vi.fn(async () => unknownX1a)}
        onSubmit={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
      />,
    );
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('알 수 없는 ICC 프로파일');
    expect(alert.textContent).not.toContain('PDF/X-4');
    expect(alert.textContent).toContain('legacy-x1a-icc');
  });
});
