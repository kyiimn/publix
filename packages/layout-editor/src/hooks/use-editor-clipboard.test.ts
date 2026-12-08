import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { EditManager } from 'layout-element/react';
import { isMutationBatching } from '../components/util/mutation-batch';
import { useEditorClipboard } from './use-editor-clipboard';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Probe = { batchingDuringRemove: boolean[]; batchingDuringPrune: boolean[] };

const createManager = (probe: Probe): EditManager => {
  const targets = [
    { data: { id: 'f1' }, remove: vi.fn(() => probe.batchingDuringRemove.push(isMutationBatching())) },
  ];
  return {
    focusedTextFrame: null,
    getTopLevelDragTargets: () => targets,
    pruneLockups: vi.fn(),
    pruneOrphanedLongDocEntries: vi.fn(() => {
      probe.batchingDuringPrune.push(isMutationBatching());
      return true;
    }),
    clearLayoutSelection: vi.fn(),
  } as unknown as EditManager;
};

describe('useEditorClipboard — long-doc prune undo unit', () => {
  it('removes frames and prunes orphans inside one mutation batch and pushes exactly one snapshot', () => {
    const probe: Probe = { batchingDuringRemove: [], batchingDuringPrune: [] };
    const manager = createManager(probe);
    const pushSnapshot = vi.fn(() => {
      // 최종 push 시점에는 배치가 이미 종료되어 있어야 한다.
      expect(isMutationBatching()).toBe(false);
    });
    const syncPageDataFromElement = vi.fn();
    const { result } = renderHook(() =>
      useEditorClipboard({
        editManagerRef: { current: manager } as React.RefObject<EditManager | null>,
        syncPageDataFromElement,
        pushSnapshot,
      }),
    );

    act(() => {
      result.current.handleDeleteSelectedLayouts();
    });

    expect(probe.batchingDuringRemove).toEqual([true]);
    expect(probe.batchingDuringPrune).toEqual([true]);
    expect(pushSnapshot).toHaveBeenCalledTimes(1);
    expect(isMutationBatching()).toBe(false);
  });

  it('cut applies the same single-batch contract', () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(() => Promise.resolve()) } });
    const probe: Probe = { batchingDuringRemove: [], batchingDuringPrune: [] };
    const manager = createManager(probe);
    const pushSnapshot = vi.fn();
    const { result } = renderHook(() =>
      useEditorClipboard({
        editManagerRef: { current: manager } as React.RefObject<EditManager | null>,
        syncPageDataFromElement: vi.fn(),
        pushSnapshot,
      }),
    );

    act(() => {
      result.current.handleCut();
    });

    expect(probe.batchingDuringRemove).toEqual([true]);
    expect(probe.batchingDuringPrune).toEqual([true]);
    expect(pushSnapshot).toHaveBeenCalledTimes(1);
  });
});
