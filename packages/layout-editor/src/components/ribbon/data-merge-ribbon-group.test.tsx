import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@publix/ui';
import { EditManagerProvider } from '../../contexts/edit-manager-context';
import { FeaturesProvider } from '../features/features-context';
import { resolveFeatures } from '../features/features';
import { DataMergeProvider, useDataMerge, type DelimiterOption } from '../data-merge';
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

const DelimiterSeeder: React.FC<{ delimiter: DelimiterOption }> = ({ delimiter }) => {
  const { setDelimiter } = useDataMerge();
  React.useEffect(() => {
    setDelimiter(delimiter);
  }, [delimiter, setDelimiter]);
  return null;
};

type RenderOptions = {
  dataMerge?: boolean;
  delimiter?: DelimiterOption;
  onSelectDataSource?: () => Promise<DataMergeSource | null | undefined>;
  /** 데이터 소스 상태를 관찰할 프로브 (예: 파싱 결과 필드 검증). */
  probe?: React.ReactNode;
};

const renderRibbon = (opts: RenderOptions = {}): ReturnType<typeof render> => {
  const setDataRecordContext = vi.fn();
  return render(
    <TooltipProvider>
      <FeaturesProvider features={resolveFeatures({ dataMerge: opts.dataMerge ?? true })}>
        <EditManagerProvider editManager={{ setDataRecordContext } as never}>
          <DataMergeProvider>
            <DelimiterSeeder delimiter={opts.delimiter ?? 'auto'} />
            {opts.probe}
            <DataMergeRibbonGroup
              {...(opts.onSelectDataSource !== undefined && { onSelectDataSource: opts.onSelectDataSource })}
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

describe('DataMergeRibbonGroup', () => {
  it('renders nothing when features.dataMerge is false', (): void => {
    const { container } = renderRibbon({ dataMerge: false });
    expect(container.textContent).toBe('');
  });

  it('loads a local CSV file through the hidden file input and resets it for reuse', async (): Promise<void> => {
    let latestSource: DataMergeSource | null = null;
    const Probe = (): null => {
      latestSource = useDataMerge().source;
      return null;
    };

    const { container } = renderRibbon({ probe: <Probe /> });
    const input = fileInput(container);

    fireEvent.change(input, { target: { files: [makeCsvFile('name,city\nAda,London\nLin,Taipei')] } });

    await waitFor(() => expect(latestSource?.records).toHaveLength(2));
    expect(screen.getByRole('button', { name: '데이터소스' })).toBeTruthy();
    expect(input.value).toBe('');
  });

  it('parses with the manually selected delimiter', async (): Promise<void> => {
    let latestSource: DataMergeSource | null = null;
    const Probe = (): null => {
      latestSource = useDataMerge().source;
      return null;
    };

    const { container } = renderRibbon({ delimiter: ',', probe: <Probe /> });

    fireEvent.change(fileInput(container), {
      target: { files: [makeCsvFile('name;note,tag\nAda;hello,first')] },
    });

    await waitFor(() => expect(latestSource?.fields).toEqual(['name;note', 'tag']));
  });

  it('keeps the previous state when the CSV file cannot be read', async (): Promise<void> => {
    const loggerError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { container } = renderRibbon();
    const file = new File(['x'], CSV_FILE_NAME, { type: 'text/csv' });
    Object.defineProperty(file, 'text', { value: () => Promise.reject(new Error('read failed')) });
    const input = fileInput(container);

    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => expect(input.value).toBe(''));
    expect(screen.getByRole('button', { name: '데이터소스' })).toBeTruthy();
    loggerError.mockRestore();
  });

  it('invokes host onSelectDataSource callback when provided', async (): Promise<void> => {
    let latestSource: DataMergeSource | null = null;
    const Probe = (): null => {
      latestSource = useDataMerge().source;
      return null;
    };

    const onSelectDataSource = vi.fn(async () => SOURCE_WITH_IMAGE_FIELD);
    renderRibbon({ onSelectDataSource, probe: <Probe /> });

    fireEvent.click(screen.getByRole('button', { name: /데이터소스/ }));
    await waitFor(() => expect(onSelectDataSource).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(latestSource?.records).toHaveLength(3));
  });
});
