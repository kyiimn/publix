import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditManagerProvider } from '../../contexts/edit-manager-context';
import { DataMergeProvider, useDataMerge } from '../data-merge';
import { DataMergePanel } from './data-merge-panel';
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

const SourceSeeder: React.FC<{ source: DataMergeSource | null }> = ({ source }) => {
  const { selectSource } = useDataMerge();
  React.useEffect(() => {
    if (source !== null) selectSource(source);
  }, [source, selectSource]);
  return null;
};

type RenderOptions = {
  source?: DataMergeSource | null;
  isTextEditing?: boolean;
  noteFocused?: boolean;
  insertDataField?: (name: string) => boolean;
  onOpenMergeDialog?: () => void;
  onSelectClose?: () => void;
};

const renderPanel = (opts: RenderOptions = {}): ReturnType<typeof render> => {
  const setDataRecordContext = vi.fn();
  const insertDataField = opts.insertDataField ?? vi.fn(() => true);
  return render(
    <EditManagerProvider editManager={{ setDataRecordContext, insertDataField } as never}>
      <DataMergeProvider>
        <SourceSeeder source={opts.source ?? null} />
        <DataMergePanel
          isTextEditing={opts.isTextEditing ?? true}
          noteFocused={opts.noteFocused ?? false}
          onOpenMergeDialog={opts.onOpenMergeDialog ?? vi.fn()}
          {...(opts.onSelectClose !== undefined && { onSelectClose: opts.onSelectClose })}
        />
      </DataMergeProvider>
    </EditManagerProvider>,
  );
};

const openFieldMenu = async (): Promise<void> => {
  fireEvent.click(screen.getByRole('button', { name: /필드 삽입/ }));
  await screen.findByRole('menu');
};

describe('DataMergePanel', () => {
  it('renders nothing without a source', (): void => {
    const { container } = renderPanel({ source: null });
    expect(container.textContent).toBe('');
  });

  it('disables field insertion when not text-editing or when note is focused', (): void => {
    renderPanel({ isTextEditing: false, source: SOURCE_WITH_IMAGE_FIELD });
    expect(screen.getByRole('button', { name: /필드 삽입/ })).toHaveProperty('disabled', true);

    cleanup();
    renderPanel({ isTextEditing: true, noteFocused: true, source: SOURCE_WITH_IMAGE_FIELD });
    expect(screen.getByRole('button', { name: /필드 삽입/ })).toHaveProperty('disabled', true);
  });

  it('excludes @-prefixed image fields and inserts selected text field', async (): Promise<void> => {
    const insertDataField = vi.fn(() => true);
    renderPanel({ source: SOURCE_WITH_IMAGE_FIELD, insertDataField });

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
    renderPanel({ source: { fields, records: fields.map((name) => ({ [name]: name === '' ? '' : 'x' })) } });
    await openFieldMenu();

    expect(await screen.findByText('Name')).toBeTruthy();
    expect(screen.getByText('City')).toBeTruthy();
    expect(screen.getAllByRole('menuitem')).toHaveLength(2);
  });

  it('supports record navigation via buttons and numeric record input', (): void => {
    renderPanel({ source: SOURCE_WITH_IMAGE_FIELD });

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
    renderPanel({ source: SOURCE_WITH_IMAGE_FIELD });
    const input = screen.getByRole('spinbutton', { name: '레코드 번호' }) as HTMLInputElement;

    fireEvent.change(input, { target: { value: '99' } });
    fireEvent.blur(input);
    expect(input.value).toBe('3');

    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);
    expect(input.value).toBe('3');
  });

  it('opens the merge dialog from the 병합 문서 생성 button', (): void => {
    const onOpenMergeDialog = vi.fn();
    renderPanel({ source: SOURCE_WITH_IMAGE_FIELD, onOpenMergeDialog });

    fireEvent.click(screen.getByRole('button', { name: /병합 문서 생성/ }));
    expect(onOpenMergeDialog).toHaveBeenCalledTimes(1);
  });

  it('restores text editing focus when the field menu closes', async (): Promise<void> => {
    const onSelectClose = vi.fn();
    const insertDataField = vi.fn(() => true);
    renderPanel({ source: SOURCE_WITH_IMAGE_FIELD, insertDataField, onSelectClose });

    await openFieldMenu();
    fireEvent.click(await screen.findByText('Name'));

    expect(insertDataField).toHaveBeenCalledWith('Name');
    await waitFor(() => expect(onSelectClose).toHaveBeenCalled());
  });
});
