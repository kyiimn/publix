import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@publix/ui';
import { EditManagerProvider } from '../../contexts/edit-manager-context';
import { FeaturesProvider } from '../features/features-context';
import { resolveFeatures } from '../features/features';
import { DataMergeProvider, useDataMerge } from '../data-merge';
import { DataMergeRibbonGroup } from './data-merge-ribbon-group';
import type { DataMergeSource } from '../../lib/data-merge';

afterEach(cleanup);

const SOURCE_WITH_IMAGE_FIELD: DataMergeSource = {
  fields: ['Name', '@Photo', 'City'],
  records: [
    { Name: 'Alice', '@Photo': 'a.png', City: 'Seoul' },
    { Name: 'Bob', '@Photo': 'b.png', City: 'Busan' },
    { Name: 'Carol', '@Photo': 'c.png', City: 'Daegu' },
  ],
};

const CSV_FILE_NAME = 'source.csv';

/** jsdom에는 `File.text()`가 없어 테스트 파일 인스턴스에 내용을 주입한다. */
const makeCsvFile = (text: string): File => {
  const file = new File([text], CSV_FILE_NAME, { type: 'text/csv' });
  Object.defineProperty(file, 'text', { value: () => Promise.resolve(text) });
  return file;
};

const SourceSeeder: React.FC<{ source: DataMergeSource | null }> = ({ source }) => {
  const { selectSource } = useDataMerge();
  React.useEffect(() => {
    if (source !== null) selectSource(source);
  }, [source, selectSource]);
  return null;
};

type RenderOptions = {
  dataMerge?: boolean;
  isTextEditing?: boolean;
  noteFocused?: boolean;
  source?: DataMergeSource | null;
  insertDataField?: (name: string) => boolean;
  onSelectDataSource?: () => Promise<DataMergeSource | null | undefined>;
  onSelectClose?: () => void;
};

const renderRibbon = (opts: RenderOptions = {}): ReturnType<typeof render> => {
  const setDataRecordContext = vi.fn();
  const insertDataField = opts.insertDataField ?? vi.fn(() => true);
  return render(
    <TooltipProvider>
      <FeaturesProvider features={resolveFeatures({ dataMerge: opts.dataMerge ?? true })}>
        <EditManagerProvider editManager={{ setDataRecordContext, insertDataField } as never}>
          <DataMergeProvider>
            <SourceSeeder source={opts.source ?? null} />
            <DataMergeRibbonGroup
              isTextEditing={opts.isTextEditing ?? true}
              noteFocused={opts.noteFocused ?? false}
              {...(opts.onSelectDataSource !== undefined && { onSelectDataSource: opts.onSelectDataSource })}
              {...(opts.onSelectClose !== undefined && { onSelectClose: opts.onSelectClose })}
            />
          </DataMergeProvider>
        </EditManagerProvider>
      </FeaturesProvider>
    </TooltipProvider>,
  );
};

const fileInput = (container: HTMLElement): HTMLInputElement => {
  const input = container.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error('Missing hidden CSV file input');
  return input;
};

const openFieldMenu = async (): Promise<void> => {
  fireEvent.click(screen.getByRole('button', { name: /필드 삽입/ }));
  await screen.findByRole('menu');
};

describe('DataMergeRibbonGroup', () => {
  it('renders nothing when features.dataMerge is false', (): void => {
    const { container } = renderRibbon({ dataMerge: false });
    expect(container.textContent).toBe('');
  });

  it('disables field insertion when not text-editing or when note is focused', (): void => {
    renderRibbon({ isTextEditing: false, source: SOURCE_WITH_IMAGE_FIELD });
    expect(screen.getByRole('button', { name: /필드 삽입/ })).toHaveProperty('disabled', true);

    cleanup();
    renderRibbon({ isTextEditing: true, noteFocused: true, source: SOURCE_WITH_IMAGE_FIELD });
    expect(screen.getByRole('button', { name: /필드 삽입/ })).toHaveProperty('disabled', true);
  });

  it('excludes @-prefixed image fields and inserts selected text field', async (): Promise<void> => {
    const insertDataField = vi.fn(() => true);
    renderRibbon({ source: SOURCE_WITH_IMAGE_FIELD, insertDataField });

    const insertBtn = screen.getByRole('button', { name: /필드 삽입/ });
    expect(insertBtn).toHaveProperty('disabled', false);
    await openFieldMenu();

    expect(await screen.findByText('Name')).toBeTruthy();
    expect(screen.getByText('City')).toBeTruthy();
    expect(screen.queryByText('@Photo')).toBeNull();

    fireEvent.click(screen.getByText('City'));
    expect(insertDataField).toHaveBeenCalledWith('City');
  });

  it('excludes blank field names from the insertion list', async (): Promise<void> => {
    const fields = ['Name', '', '   ', 'City'];
    renderRibbon({ source: { fields, records: fields.map((name) => ({ [name]: name === '' ? '' : 'x' })) } });
    await openFieldMenu();

    expect(await screen.findByText('Name')).toBeTruthy();
    expect(screen.getByText('City')).toBeTruthy();
    expect(screen.getAllByRole('menuitem')).toHaveLength(2);
  });

  it('loads a local CSV file through the hidden file input and resets it for reuse', async (): Promise<void> => {
    const { container } = renderRibbon();
    const input = fileInput(container);

    fireEvent.change(input, { target: { files: [makeCsvFile('name,city\nAda,London\nLin,Taipei')] } });

    await waitFor(() => expect(screen.getByText('/ 2')).toBeTruthy());
    expect(screen.getByRole('button', { name: '데이터 소스 변경' })).toBeTruthy();
    expect(input.value).toBe('');
    await openFieldMenu();
    expect(await screen.findByText('city')).toBeTruthy();
    expect(screen.getByText('name')).toBeTruthy();
  });

  it('parses with the manually selected delimiter', async (): Promise<void> => {
    const user = userEvent.setup();
    const { container } = renderRibbon();
    const delimiterTrigger = screen.getByRole('combobox', { name: 'CSV 구분자' });

    await user.click(delimiterTrigger);
    await user.click(await screen.findByRole('option', { name: '구분자: 쉼표 (,)' }));
    await waitFor(() => expect(delimiterTrigger.textContent).toContain('쉼표'));

    fireEvent.change(fileInput(container), {
      target: { files: [makeCsvFile('name;note,tag\nAda;hello,first')] },
    });
    await waitFor(() => expect(screen.getByText('/ 1')).toBeTruthy());

    await openFieldMenu();
    expect(await screen.findByText('name;note')).toBeTruthy();
    expect(screen.getByText('tag')).toBeTruthy();
  });

  it('keeps the previous state when the CSV file cannot be read', async (): Promise<void> => {
    const loggerError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { container } = renderRibbon();
    const file = new File(['x'], CSV_FILE_NAME, { type: 'text/csv' });
    Object.defineProperty(file, 'text', { value: () => Promise.reject(new Error('read failed')) });
    const input = fileInput(container);

    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => expect(input.value).toBe(''));
    expect(screen.getByRole('button', { name: '데이터 소스 선택' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '병합 문서 생성' })).toHaveProperty('disabled', true);
    loggerError.mockRestore();
  });

  it('supports record navigation via buttons and numeric record input', (): void => {
    renderRibbon({ source: SOURCE_WITH_IMAGE_FIELD });

    const input = screen.getByRole('spinbutton', { name: '레코드 번호' }) as HTMLInputElement;
    expect(input.value).toBe('1');

    fireEvent.click(screen.getByRole('button', { name: '다음 레코드' }));
    expect(input.value).toBe('2');

    fireEvent.change(input, { target: { value: '3' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input.value).toBe('3');
    expect(screen.getByRole('button', { name: '다음 레코드' })).toHaveProperty('disabled', true);
  });

  it('clamps an out-of-range record number to the nearest record', (): void => {
    renderRibbon({ source: SOURCE_WITH_IMAGE_FIELD });
    const input = screen.getByRole('spinbutton', { name: '레코드 번호' }) as HTMLInputElement;

    fireEvent.change(input, { target: { value: '99' } });
    fireEvent.blur(input);
    expect(input.value).toBe('3');

    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);
    expect(input.value).toBe('3');
  });

  it('invokes host onSelectDataSource callback when provided and hides the delimiter selector', async (): Promise<void> => {
    const onSelectDataSource = vi.fn(async () => SOURCE_WITH_IMAGE_FIELD);
    renderRibbon({ onSelectDataSource });

    expect(screen.queryByRole('combobox', { name: 'CSV 구분자' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /데이터 소스 선택/ }));
    await waitFor(() => expect(onSelectDataSource).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByText('/ 3')).toBeTruthy());
  });

  it('restores text editing focus when the field menu closes', async (): Promise<void> => {
    const onSelectClose = vi.fn();
    const insertDataField = vi.fn(() => true);
    renderRibbon({ source: SOURCE_WITH_IMAGE_FIELD, insertDataField, onSelectClose });

    await openFieldMenu();
    fireEvent.click(await screen.findByText('Name'));

    expect(insertDataField).toHaveBeenCalledWith('Name');
    await waitFor(() => expect(onSelectClose).toHaveBeenCalled());
  });
});
