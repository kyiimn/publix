import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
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
    collectReferencedNotes: vi.fn(() => ({ footnotes: [], endnotes: [] })),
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

  it('paste remaps note references and loads remapped frames into the place gun', async () => {
    const clipboardText = `${'publix-layout-frames:v2\n'}${JSON.stringify({
      frames: [
        {
          type: 'frame',
          id: 'f1',
          position: 'absolute',
          left: 0,
          top: 0,
          width: 100,
          height: 100,
          children: {
            type: 'text-frame',
            id: 'tf1',
            content: ['본문', { content: '1', footnoteId: 'fn-1' }],
          },
        },
      ],
      notes: { footnotes: [{ id: 'fn-1', content: '각주 본문' }], endnotes: [] },
    })}`;
    vi.stubGlobal('navigator', {
      clipboard: {
        readText: vi.fn(() => Promise.resolve(clipboardText)),
        writeText: vi.fn(() => Promise.resolve()),
      },
    });

    const loadPlaceGun = vi.fn();
    const setPendingNoteEntries = vi.fn();
    const manager = {
      focusedTextFrame: null,
      loadPlaceGun,
      setPendingNoteEntries,
    } as unknown as EditManager;

    const { result } = renderHook(() =>
      useEditorClipboard({
        editManagerRef: { current: manager } as React.RefObject<EditManager | null>,
        syncPageDataFromElement: vi.fn(),
        pushSnapshot: vi.fn(),
      }),
    );

    act(() => {
      result.current.handlePaste();
    });

    await waitFor(() => {
      expect(setPendingNoteEntries).toHaveBeenCalledTimes(1);
    });

    const [footnotes, endnotes] = setPendingNoteEntries.mock.calls[0] as [
      { id: string; content: string }[],
      unknown[],
    ];
    expect(footnotes).toHaveLength(1);
    expect(footnotes[0]?.id).not.toBe('fn-1');
    expect(footnotes[0]?.content).toBe('각주 본문');
    expect(endnotes).toHaveLength(0);

    expect(loadPlaceGun).toHaveBeenCalledTimes(1);
    const [items] = loadPlaceGun.mock.calls[0] as [
      { content: { frameData: { children: { content: ({ footnoteId?: string } | string)[] } } } }[],
    ];
    const content = items[0]?.content.frameData.children.content ?? [];
    const fnItem = content.find((i): i is { footnoteId: string } => typeof i === 'object' && i.footnoteId !== undefined);
    expect(fnItem?.footnoteId).toBe(footnotes[0]?.id);
  });

  it('handleCopy in focused text frame uses controller.selection and writes note-excluded text without execCommand', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const execCommand = vi.fn(() => true);
    Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true });

    const getPlainText = vi.fn(() => '본문끝');
    const textarea = document.createElement('textarea');
    textarea.value = '본문1끝';
    textarea.selectionStart = 0;
    textarea.selectionEnd = 4;

    const manager = {
      focusedTextFrame: {
        editController: {
          selection: {
            normalized: () => ({
              start: { textOffset: 10 },
              end: { textOffset: 14 },
            }),
          },
          getPlainText,
        },
        shadowRoot: {
          activeElement: textarea,
          querySelector: () => textarea,
        },
      },
    } as unknown as EditManager;

    const { result } = renderHook(() =>
      useEditorClipboard({
        editManagerRef: { current: manager } as React.RefObject<EditManager | null>,
        syncPageDataFromElement: vi.fn(),
        pushSnapshot: vi.fn(),
      }),
    );

    act(() => {
      result.current.handleCopy();
    });

    expect(getPlainText).toHaveBeenCalledWith(10, 14);
    expect(execCommand).not.toHaveBeenCalled();
    expect(writeText).toHaveBeenCalledWith('본문끝');
  });
});
