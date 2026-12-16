import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DataMergeOptions, DataRecord } from 'layout-element/react';
import { EditManagerProvider } from '../../contexts/edit-manager-context';
import { DataMergeProvider, useDataMerge } from './data-merge-context';
import { MergeDialog } from './merge-dialog';
import { DataMergeOptionsDialog } from './placement-options-dialog';
import { OversetReportDialog } from './overset-report-dialog';
import type { DataMergeSource } from '../../lib/data-merge';

afterEach(cleanup);

const SAMPLE_SOURCE: DataMergeSource = {
  fields: ['Name'],
  records: [{ Name: 'R1' }, { Name: 'R2' }, { Name: 'R3' }],
};

const SourceSeeder: React.FC<{ source: DataMergeSource }> = ({ source }) => {
  const { selectSource } = useDataMerge();
  React.useEffect(() => {
    selectSource(source);
  }, [source, selectSource]);
  return null;
};

type SubmitHandler = (records: DataRecord[], options: DataMergeOptions, checkOverset: boolean) => string | null;

const renderWithSource = (ui: React.ReactElement): ReturnType<typeof render> =>
  render(
    <EditManagerProvider editManager={{ setDataRecordContext: vi.fn() } as never}>
      <DataMergeProvider>
        <SourceSeeder source={SAMPLE_SOURCE} />
        {ui}
      </DataMergeProvider>
    </EditManagerProvider>,
  );

const renderMergeDialog = (onSubmit: SubmitHandler): { onOpenChange: ReturnType<typeof vi.fn> } => {
  const onOpenChange = vi.fn();
  renderWithSource(<MergeDialog open onOpenChange={onOpenChange} canReportOverset onSubmit={onSubmit} />);
  return { onOpenChange };
};

const recordRangeCombobox = (): HTMLElement => {
  const el = screen.getAllByRole('combobox')[0];
  if (!el) throw new Error('Missing record range combobox');
  return el;
};

describe('Data Merge Dialogs', () => {
  it('MergeDialog submits all records with Records/Options tab choices', async (): Promise<void> => {
    const onSubmit = vi.fn<SubmitHandler>(() => null);
    const { onOpenChange } = renderMergeDialog(onSubmit);

    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: /옵션/ }));
    await user.click(screen.getByRole('switch', { name: '빈 필드 줄 제거' }));
    await user.click(screen.getByRole('switch', { name: '병합 후 오버셋 리포트 생성' }));

    fireEvent.click(screen.getByRole('button', { name: '병합' }));
    expect(onSubmit).toHaveBeenCalledWith(
      SAMPLE_SOURCE.records,
      { recordsPerPage: 'single', removeBlankLines: true },
      true,
    );
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it('MergeDialog submits only the selected single record', async (): Promise<void> => {
    const onSubmit = vi.fn<SubmitHandler>(() => null);
    renderMergeDialog(onSubmit);

    const user = userEvent.setup();
    await user.click(recordRangeCombobox());
    await user.click(await screen.findByRole('option', { name: '단일 레코드' }));
    fireEvent.change(screen.getByLabelText(/레코드 번호/) as HTMLInputElement, { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: '병합' }));

    expect(onSubmit).toHaveBeenCalledWith([{ Name: 'R2' }], { recordsPerPage: 'single', removeBlankLines: false }, false);
  });

  it('MergeDialog clamps the record range and swaps a reversed start/end', async (): Promise<void> => {
    const onSubmit = vi.fn<SubmitHandler>(() => null);
    renderMergeDialog(onSubmit);

    const user = userEvent.setup();
    await user.click(recordRangeCombobox());
    await user.click(await screen.findByRole('option', { name: '레코드 범위' }));
    fireEvent.change((await screen.findByLabelText(/시작/)) as HTMLInputElement, { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText(/끝/) as HTMLInputElement, { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: '병합' }));

    expect(onSubmit).toHaveBeenCalledWith(
      [{ Name: 'R2' }, { Name: 'R3' }],
      { recordsPerPage: 'single', removeBlankLines: false },
      false,
    );
  });

  it('MergeDialog keeps the dialog open and reports the failure message', (): void => {
    const onOpenChange = vi.fn();
    const message = '병합을 실행할 수 없습니다. (mergeDocumentData: template must have at least 1 page)';
    renderWithSource(
      <MergeDialog open onOpenChange={onOpenChange} canReportOverset={false} onSubmit={() => message} />,
    );

    fireEvent.click(screen.getByRole('button', { name: '병합' }));

    expect(screen.getByRole('alert').textContent).toBe(message);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('DataMergeOptionsDialog allows clearing numeric inputs and omits empty tileColumns', async (): Promise<void> => {
    let latestOptions: unknown;
    const Probe: React.FC = () => {
      latestOptions = useDataMerge().options;
      return null;
    };

    renderWithSource(
      <>
        <Probe />
        <DataMergeOptionsDialog open onOpenChange={vi.fn()} />
      </>,
    );

    const user = userEvent.setup();
    await user.click(await screen.findByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: '페이지당 N 레코드 (타일)' }));

    const perPageInput = screen.getByLabelText('페이지당 레코드 수') as HTMLInputElement;
    fireEvent.change(perPageInput, { target: { value: '' } });
    expect(perPageInput.value).toBe('');
    fireEvent.change(perPageInput, { target: { value: '4' } });

    const spacingInput = screen.getByLabelText('타일 간격 (mm)') as HTMLInputElement;
    fireEvent.change(spacingInput, { target: { value: '2.5' } });

    fireEvent.click(screen.getByRole('button', { name: '적용' }));
    await waitFor(() => {
      expect(latestOptions).toEqual({
        recordsPerPage: 4,
        tileSpacing: 2.5,
        removeBlankLines: false,
      });
    });
  });

  it('DataMergeOptionsDialog edits the CSV delimiter only in local mode', async (): Promise<void> => {
    let latestDelimiter: unknown;
    const Probe: React.FC = () => {
      latestDelimiter = useDataMerge().delimiter;
      return null;
    };

    renderWithSource(
      <>
        <Probe />
        <DataMergeOptionsDialog open showDelimiter onOpenChange={vi.fn()} />
      </>,
    );

    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: 'CSV 구분자' }));
    await user.click(await screen.findByRole('option', { name: '세미콜론 (;)' }));

    await waitFor(() => expect(latestDelimiter).toBe(';'));
  });

  it('OversetReportDialog renders empty state and overflow frames', (): void => {
    const { rerender } = render(
      <OversetReportDialog open onOpenChange={vi.fn()} report={{ total: 0, frames: [] }} />,
    );
    expect(screen.getByText('오버셋 텍스트가 없습니다.')).toBeTruthy();

    rerender(
      <OversetReportDialog
        open
        onOpenChange={vi.fn()}
        report={{ total: 1, frames: [{ frameId: 'tf-1', overflowLines: 3 }] }}
      />,
    );
    expect(screen.getByText('tf-1')).toBeTruthy();
    expect(screen.getByText('3줄 넘침')).toBeTruthy();
  });
});
