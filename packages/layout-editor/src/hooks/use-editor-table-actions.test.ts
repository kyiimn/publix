import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { EditManager } from 'layout-element/react';
import type { LayoutTableCellElement, LayoutTableElement } from 'layout-element';
import { useEditorTableActions } from './use-editor-table-actions';

afterEach(() => {
  cleanup();
});

const createMockEditManager = (): EditManager => {
  const listeners = new Map<string, Set<(e: unknown) => void>>();
  return {
    addEventListener: (type: string, fn: (e: unknown) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: (e: unknown) => void) => {
      listeners.get(type)?.delete(fn);
    },
    splitTableToNextFrame: vi.fn(() => ({ linked: false })),
  } as unknown as EditManager;
};

const createMockTableSetup = (options?: {
  cellLabel?: string;
  colspan?: number;
  rowspan?: number;
}) => {
  const structureEditor = {
    insertRowAbove: vi.fn(),
    insertRowBelow: vi.fn(),
    insertColLeft: vi.fn(),
    insertColRight: vi.fn(),
    deleteRow: vi.fn(),
    deleteCol: vi.fn(),
    mergeCells: vi.fn(),
    unmergeCell: vi.fn(),
    equalizeWidth: vi.fn(),
    equalizeHeight: vi.fn(),
    setRowOptions: vi.fn(),
    setTableOptions: vi.fn(),
  };

  let kcSelection: unknown = null;
  const keyboardController = {
    get selection() {
      return kcSelection;
    },
    set selection(val: unknown) {
      kcSelection = val;
    },
  };

  const tableEl = {
    structureEditor,
    keyboardController,
    data: {
      type: 'table',
      headerRowCount: 1,
      footerRowCount: 2,
      children: [
        { type: 'tr', height: 10, children: [] },
        {
          type: 'tr',
          height: 15,
          heightMode: 'at-least',
          maxHeight: 40,
          keepWithNext: true,
          breakBefore: 'frame',
          children: [],
        },
      ],
    },
  } as unknown as LayoutTableElement;

  const td = {
    cellLabel: options?.cellLabel ?? 'B3',
    colspan: options?.colspan ?? 1,
    rowspan: options?.rowspan ?? 1,
    borderTopWidth: 0,
    borderRightWidth: 0,
    borderBottomWidth: 0,
    borderLeftWidth: 0,
    diagonals: [],
    closest: (selector: string) => (selector === 'x-layout-table' ? tableEl : null),
  } as unknown as LayoutTableCellElement;

  return { td, tableEl, structureEditor, keyboardController };
};

describe('useEditorTableActions (비-블록 단일 셀 포커스)', () => {
  it('cellBlockActive=false여도 selectedTds로 행/표 옵션과 분할 가능 여부를 동기화한다', () => {
    const manager = createMockEditManager();
    const editManagerRef = { current: manager } as React.RefObject<EditManager | null>;
    const { td } = createMockTableSetup({ cellLabel: 'B3', colspan: 2, rowspan: 1 });

    const { result } = renderHook(() =>
      useEditorTableActions({
        editManagerRef,
        selectedTds: [td],
        syncPageDataFromElement: vi.fn(),
        pushSnapshot: vi.fn(),
      }),
    );

    expect(result.current.cellBlockActive).toBe(false);
    expect(result.current.canMerge).toBe(false);
    expect(result.current.canEqualize).toBe(false);
    expect(result.current.canUnmerge).toBe(true);
    expect(result.current.selectedCellCount).toBe(1);
    // 'B3' -> row index 1 (0-based), col index 2
    expect(result.current.rowAutoGrow).toBe(true);
    expect(result.current.rowHeightMm).toBe(15);
    expect(result.current.rowMaxHeightMm).toBe(40);
    expect(result.current.rowKeepWithNext).toBe(true);
    expect(result.current.rowBreakBefore).toBe(true);
    expect(result.current.headerRowCount).toBe(1);
    expect(result.current.footerRowCount).toBe(2);
  });

  it('insertRowBelow가 셀 블록 없이도 포커스 셀 좌표(B3 -> row 1, col 2)를 임시 설정 후 복원한다', () => {
    const manager = createMockEditManager();
    const editManagerRef = { current: manager } as React.RefObject<EditManager | null>;
    const { td, structureEditor, keyboardController } = createMockTableSetup({ cellLabel: 'B3' });
    const syncPageDataFromElement = vi.fn();
    const pushSnapshot = vi.fn();

    let selectionDuringInsert: unknown = null;
    structureEditor.insertRowBelow.mockImplementation(() => {
      selectionDuringInsert = keyboardController.selection;
    });

    const { result } = renderHook(() =>
      useEditorTableActions({
        editManagerRef,
        selectedTds: [td],
        syncPageDataFromElement,
        pushSnapshot,
      }),
    );

    act(() => {
      result.current.insertRowBelow();
    });

    expect(structureEditor.insertRowBelow).toHaveBeenCalledTimes(1);
    expect(selectionDuringInsert).toEqual({
      mode: 'single',
      anchor: { row: 1, col: 2 },
      focus: { row: 1, col: 2 },
      selectMode: 'cell',
    });
    expect(keyboardController.selection).toBeNull();
    expect(syncPageDataFromElement).toHaveBeenCalledTimes(1);
    expect(pushSnapshot).toHaveBeenCalledTimes(1);
  });

  it('unmerge, applyTableBorder, applyTableDiagonalAction, toggleRowAutoGrow가 셀 블록 없이 동작한다', () => {
    const manager = createMockEditManager();
    const editManagerRef = { current: manager } as React.RefObject<EditManager | null>;
    const { td, structureEditor } = createMockTableSetup({ cellLabel: 'B3', colspan: 2 });
    const syncPageDataFromElement = vi.fn();
    const pushSnapshot = vi.fn();

    const { result } = renderHook(() =>
      useEditorTableActions({
        editManagerRef,
        selectedTds: [td],
        syncPageDataFromElement,
        pushSnapshot,
      }),
    );

    act(() => {
      result.current.unmerge();
    });
    expect(structureEditor.unmergeCell).toHaveBeenCalledWith({ row: 1, col: 2 });

    act(() => {
      result.current.applyTableBorder('top', { width: 0.5, color: 'Black', style: 'solid' });
    });
    expect(td.borderTopWidth).toBe(0.5);

    act(() => {
      result.current.applyTableDiagonalAction('tl-br', 0.3, 'Black');
    });
    expect(td.diagonals).toEqual(['tl-br']);
    expect(td.diagonalWidth).toBe(0.3);
    expect(td.diagonalColor).toBe('Black');

    act(() => {
      result.current.toggleRowAutoGrow();
    });
    expect(structureEditor.setRowOptions).toHaveBeenCalledWith([1], { heightMode: 'exact' });
    expect(syncPageDataFromElement).toHaveBeenCalledTimes(4);
    expect(pushSnapshot).toHaveBeenCalledTimes(4);
  });

  it('setRowOptions로 td가 DOM에서 분리되더라도 toggleRowAutoGrow를 켜고 끄기를 반복할 수 있다', () => {
    const manager = createMockEditManager();
    const editManagerRef = { current: manager } as React.RefObject<EditManager | null>;
    const { td, tableEl, structureEditor } = createMockTableSetup({ cellLabel: 'A1' });
    // 초기에는 exact 모드
    (tableEl.data.children![0] as { heightMode?: string }).heightMode = undefined;
    Object.defineProperty(tableEl, 'isConnected', { value: true, configurable: true });

    let tdDetached = false;
    td.closest = ((sel: string) =>
      !tdDetached && sel === 'x-layout-table' ? tableEl : null) as typeof td.closest;

    (structureEditor.setRowOptions as ReturnType<typeof vi.fn>).mockImplementation(
      (_rows: number[], opts: { heightMode?: string }) => {
        // table.element.ts set data 재구축으로 기존 td가 분리되는 상황 시뮬레이션
        tdDetached = true;
        (tableEl.data.children![0] as { heightMode?: string }).heightMode = opts.heightMode;
      },
    );

    const syncPageDataFromElement = vi.fn();
    const pushSnapshot = vi.fn();

    const { result, rerender } = renderHook(
      (props: { selectedTds: readonly LayoutTableCellElement[] }) =>
        useEditorTableActions({
          editManagerRef,
          selectedTds: props.selectedTds,
          syncPageDataFromElement,
          pushSnapshot,
        }),
      { initialProps: { selectedTds: [td] } },
    );

    expect(result.current.rowAutoGrow).toBe(false);

    // 1. 켜기
    act(() => {
      result.current.toggleRowAutoGrow();
    });
    expect(result.current.rowAutoGrow).toBe(true);
    expect(structureEditor.setRowOptions).toHaveBeenLastCalledWith([0], { heightMode: 'at-least' });

    // 리렌더로 syncStateFromSingleCell 재실행 (분리된 td 참조)
    rerender({ selectedTds: [td] });
    expect(result.current.rowAutoGrow).toBe(true);

    // 2. 끄기 — structureEditorRef가 유지되어 정상 동작해야 함
    act(() => {
      result.current.toggleRowAutoGrow();
    });
    expect(result.current.rowAutoGrow).toBe(false);
    expect(structureEditor.setRowOptions).toHaveBeenLastCalledWith([0], { heightMode: 'exact' });

    // 3. 다시 켜기
    act(() => {
      result.current.toggleRowAutoGrow();
    });
    expect(result.current.rowAutoGrow).toBe(true);
    expect(structureEditor.setRowOptions).toHaveBeenLastCalledWith([0], { heightMode: 'at-least' });
  });

  it('표분할·자동확장·유지·분할시작 실행 전 대기 중인 편집분을 flush하고 undo/redo 리비전 변경 시 상태를 재동기화한다', () => {
    const callOrder: string[] = [];
    const manager = createMockEditManager();
    (manager as unknown as { splitTableToNextFrame: ReturnType<typeof vi.fn> }).splitTableToNextFrame = vi.fn(() => {
      callOrder.push('splitTableToNextFrame');
      return { targetFrameId: 'cont-1', linked: true };
    });
    const editManagerRef = { current: manager } as React.RefObject<EditManager | null>;
    const { td, tableEl, structureEditor } = createMockTableSetup({ cellLabel: 'A1' });
    const outerFrame = {
      id: 'table-frame-1',
      localName: 'x-layout-frame',
      querySelector: () => tableEl,
    } as unknown as HTMLElement;
    (tableEl as unknown as { isConnected?: boolean; closest?: (sel: string) => unknown }).isConnected = true;
    (tableEl as unknown as { closest?: (sel: string) => unknown }).closest = (sel: string) =>
      sel === 'x-layout-frame' ? outerFrame : null;
    (structureEditor.setRowOptions as ReturnType<typeof vi.fn>).mockImplementation((_rows: number[], opts: Record<string, unknown>) => {
      callOrder.push('setRowOptions');
      const rows = (tableEl as unknown as { data: { children: Array<Record<string, unknown>> } }).data.children;
      rows[0] = { ...rows[0], ...opts };
    });

    const flushPendingMutations = vi.fn(() => callOrder.push('flush'));
    const syncPageDataFromElement = vi.fn(() => callOrder.push('sync'));
    const pushSnapshot = vi.fn(() => callOrder.push('push'));
    const onThreadChanged = vi.fn(() => callOrder.push('threadChanged'));

    const { result, rerender } = renderHook(
      ({ documentRevision }: { documentRevision: number }) =>
        useEditorTableActions({
          editManagerRef,
          selectedTds: [td],
          selectedLayouts: [outerFrame],
          syncPageDataFromElement,
          pushSnapshot,
          flushPendingMutations,
          onThreadChanged,
          documentRevision,
        }),
      { initialProps: { documentRevision: 0 } },
    );

    // 1. 표분할: flush → splitTableToNextFrame → sync → push → threadChanged
    act(() => {
      result.current.splitTableToNextFrame();
    });
    expect(callOrder).toEqual(['flush', 'splitTableToNextFrame', 'sync', 'push', 'threadChanged']);

    // 2. 자동확장·유지·분할시작: 각각 실행 전 flush 선행
    callOrder.length = 0;
    act(() => {
      result.current.toggleRowAutoGrow();
      result.current.toggleRowKeepWithNext();
      result.current.toggleRowBreakBefore();
    });
    expect(callOrder).toEqual([
      'flush', 'setRowOptions', 'sync', 'push',
      'flush', 'setRowOptions', 'sync', 'push',
      'flush', 'setRowOptions', 'sync', 'push',
    ]);
    expect(result.current.rowAutoGrow).toBe(true);
    expect(result.current.rowKeepWithNext).toBe(true);
    expect(result.current.rowBreakBefore).toBe(true);

    // 3. undo 복원 시뮬레이션: tableEl.data가 이전 상태로 돌아가고 documentRevision이 증가하면 리본 상태도 복원
    (tableEl as unknown as { data: { children: Array<Record<string, unknown>> } }).data = {
      type: 'table',
      children: [{ type: 'tr', height: 10, children: [] }],
    } as unknown as { children: Array<Record<string, unknown>> };
    rerender({ documentRevision: 1 });
    expect(result.current.rowAutoGrow).toBe(false);
    expect(result.current.rowKeepWithNext).toBe(false);
    expect(result.current.rowBreakBefore).toBe(false);
  });
});
