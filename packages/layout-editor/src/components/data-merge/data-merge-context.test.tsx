import * as React from 'react';
import { act, render, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { EditManagerProvider } from '../../contexts/edit-manager-context';
import { DataMergeProvider, useDataMerge, type DataMergeContextValue } from './data-merge-context';
import type { DataMergeSource } from '../../lib/data-merge';

const SAMPLE_SOURCE: DataMergeSource = {
  fields: ['Name', 'City'],
  records: [
    { Name: 'Alice', City: 'Seoul' },
    { Name: 'Bob', City: 'Busan' },
  ],
};

describe('DataMergeProvider / useDataMerge', () => {
  it('throws when used outside DataMergeProvider', (): void => {
    expect(() => renderHook(() => useDataMerge())).toThrow('useDataMerge must be used within DataMergeProvider');
  });

  it('does not call setDataRecordContext on initial mount when preview is OFF', (): void => {
    const setDataRecordContext = vi.fn();
    const wrapper = ({ children }: { children: React.ReactNode }): React.ReactElement => (
      <EditManagerProvider editManager={{ setDataRecordContext } as never}>
        <DataMergeProvider>{children}</DataMergeProvider>
      </EditManagerProvider>
    );

    const { result } = renderHook(() => useDataMerge(), { wrapper });
    expect(result.current.source).toBeNull();
    expect(result.current.previewEnabled).toBe(false);
    expect(setDataRecordContext).not.toHaveBeenCalled();
  });

  it('injects active record on preview ON, clamps indices (including NaN), and clears cleanly', (): void => {
    const setDataRecordContext = vi.fn();
    const wrapper = ({ children }: { children: React.ReactNode }): React.ReactElement => (
      <EditManagerProvider editManager={{ setDataRecordContext } as never}>
        <DataMergeProvider>{children}</DataMergeProvider>
      </EditManagerProvider>
    );

    const { result } = renderHook(() => useDataMerge(), { wrapper });

    act(() => result.current.selectSource(SAMPLE_SOURCE));
    expect(setDataRecordContext).not.toHaveBeenCalled();

    act(() => result.current.setPreviewEnabled(true));
    expect(setDataRecordContext).toHaveBeenLastCalledWith({ Name: 'Alice', City: 'Seoul' });

    act(() => result.current.setActiveRecordIndex(1));
    expect(result.current.activeRecordIndex).toBe(1);
    expect(setDataRecordContext).toHaveBeenLastCalledWith({ Name: 'Bob', City: 'Busan' });

    // Clamps out-of-range and NaN/Infinity safely
    act(() => result.current.setActiveRecordIndex(99));
    expect(result.current.activeRecordIndex).toBe(1);
    act(() => result.current.setActiveRecordIndex(Number.NaN));
    expect(result.current.activeRecordIndex).toBe(0);

    act(() => result.current.clearSource());
    expect(result.current.source).toBeNull();
    expect(result.current.previewEnabled).toBe(false);
    expect(result.current.activeRecordIndex).toBe(0);
    expect(setDataRecordContext).toHaveBeenLastCalledWith(undefined);
  });

  it('re-injects the active record when the edit manager instance is replaced', (): void => {
    type Manager = { setDataRecordContext: ReturnType<typeof vi.fn> };
    const firstManager: Manager = { setDataRecordContext: vi.fn() };
    const secondManager: Manager = { setDataRecordContext: vi.fn() };
    let latest: DataMergeContextValue | undefined;
    const Probe: React.FC = () => {
      const value = useDataMerge();
      React.useEffect(() => {
        latest = value;
      });
      return null;
    };
    const tree = (manager: Manager | null): React.ReactElement => (
      <EditManagerProvider editManager={manager as never}>
        <DataMergeProvider>
          <Probe />
        </DataMergeProvider>
      </EditManagerProvider>
    );
    const readContext = (): DataMergeContextValue => {
      if (latest === undefined) throw new Error('Data merge context is not ready');
      return latest;
    };
    const { rerender } = render(tree(null));

    act(() => readContext().selectSource(SAMPLE_SOURCE));
    act(() => readContext().setPreviewEnabled(true));
    rerender(tree(firstManager));
    expect(firstManager.setDataRecordContext).toHaveBeenCalledTimes(1);
    expect(firstManager.setDataRecordContext).toHaveBeenLastCalledWith(SAMPLE_SOURCE.records[0]);

    rerender(tree(secondManager));
    expect(secondManager.setDataRecordContext).toHaveBeenCalledTimes(1);
    expect(secondManager.setDataRecordContext).toHaveBeenLastCalledWith(SAMPLE_SOURCE.records[0]);
  });
});
