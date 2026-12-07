import * as React from 'react';
import type { EditManager, EditManagerEvent, TableStructureEditor, TableCellSelection } from 'layout-element/react';
import type { LayoutFrameElement, LayoutTableElement, LayoutTableCellElement } from 'layout-element';
import {
  resolveSelectionBounds,
  applyFaces,
  applySingleCellBorder,
  applyTableDiagonal,
  applySingleCellDiagonal,
  type TableBorderSide,
  type TableBorderFaceValue,
  type TableDiagonalSide,
} from '../components/index';

type UseEditorTableActionsOptions = {
  /** EditManager ref — cellSelectionChange 이벤트 구독용. */
  editManagerRef: React.RefObject<EditManager | null>;
  /** 현재 선택된 레이아웃에서 해석된 표 셀(TD) 목록 (비-블록 단일/다중 셀 포커스용). */
  selectedTds: readonly LayoutTableCellElement[];
  /** 현재 선택된 레이아웃 요소 목록 (표 컨테이너 프레임 선택 시 표 해석 폴백용). */
  selectedLayouts?: readonly HTMLElement[];
  /** LayoutDocumentElement.data 동기화 콜백. */
  syncPageDataFromElement: () => void;
  /** undo 스택에 현재 상태 push. */
  pushSnapshot: () => void;
  /** 표 변경/분할 직전 대기 중인 텍스트 디바운스·rAF 변경분을 먼저 스냅샷으로 확정. */
  flushPendingMutations?: () => void;
  /** 표 스레딩(표분할) 변경 후 스레드 UI 리비전 갱신 콜백. */
  onThreadChanged?: () => void;
  /** undo/redo 등 외부 문서 복원 시 리본 표 상태를 재동기화하기 위한 리비전. */
  documentRevision?: number;
};

/**
 * 셀 라벨(예: 'A1', 'B3', 'AA2')을 0-based `{ row, col }` 좌표로 변환한다.
 */
const parseCellLabel = (label: string): { row: number; col: number } | null => {
  const match = label.match(/^([A-Z]+)(\d+)$/);
  if (!match) return null;
  const rowStr = match[1]!;
  const col = parseInt(match[2]!, 10) - 1;
  let row = 0;
  for (let i = 0; i < rowStr.length; i++) {
    row = row * 26 + (rowStr.charCodeAt(i) - 64);
  }
  row -= 1;
  return { row, col };
};

export type UseEditorTableActionsResult = {
  cellBlockActive: boolean;
  canMerge: boolean;
  canUnmerge: boolean;
  canEqualize: boolean;
  insertRowAbove: () => void;
  insertRowBelow: () => void;
  insertColLeft: () => void;
  insertColRight: () => void;
  deleteRow: () => void;
  deleteCol: () => void;
  merge: () => void;
  unmerge: () => void;
  equalizeColWidth: () => void;
  equalizeRowHeight: () => void;
  /** 선택된 셀 수. 단일 셀(포커스만)이면 1. */
  selectedCellCount: number;
  /** 표 테두리 주입 실행. side 방향의 면에 face를 적용한다. */
  applyTableBorder: (side: TableBorderSide, face: TableBorderFaceValue) => void;
  /** 표 대각선 토글 실행. side 방향 대각선을 선택 영역 셀에 적용/해제한다. */
  applyTableDiagonalAction: (side: TableDiagonalSide, width: number, color: string | undefined) => void;
  /** 선택 행의 자동 높이 확장(at-least) 활성 여부. */
  rowAutoGrow: boolean;
  /** 선택 행들의 자동 높이 확장(at-least ↔ exact) 토글. */
  toggleRowAutoGrow: () => void;
  /** 현재 표의 반복 머리글 행 수. */
  headerRowCount: number;
  /** 반복 머리글 행 수 설정. */
  setHeaderRowCount: (count: number) => void;
  /** 선택 행의 설정 높이/최소 높이(mm). */
  rowHeightMm: number;
  /** 선택 행의 높이/최소 높이(mm) 설정. */
  setRowHeightMm: (heightMm: number) => void;
  /** 선택 행의 최대 높이(mm, 0이면 무제한). */
  rowMaxHeightMm: number;
  /** 선택 행의 최대 높이(mm, 0이면 무제한) 설정. */
  setRowMaxHeightMm: (maxHeightMm: number) => void;
  /** 현재 표의 반복 바닥글 행 수. */
  footerRowCount: number;
  /** 반복 바닥글 행 수 설정. */
  setFooterRowCount: (count: number) => void;
  /** 선택 행의 다음 행과 함께 유지(keepWithNext) 여부. */
  rowKeepWithNext: boolean;
  /** 선택 행의 keepWithNext 토글. */
  toggleRowKeepWithNext: () => void;
  /** 선택 행의 다음 프레임에서 시작(breakBefore === 'frame') 여부. */
  rowBreakBefore: boolean;
  /** 선택 행의 breakBefore('auto' ↔ 'frame') 토글. */
  toggleRowBreakBefore: () => void;
  /** 현재 표를 다음 빈 프레임(또는 새 페이지)으로 분할 연결. */
  splitTableToNextFrame: () => void;
};

/**
 * 표 셀 블록(F5/F7/F8) 선택 상태를 추적하고 행/열 삽입/삭제, 병합/분할,
 * 균등분할 액션을 제공하는 훅.
 *
 * `cellSelectionChange` EditManager 이벤트를 구독하여 셀 블록 활성 여부,
 * 병합/분할/균등분할 가능 여부를 갱신한다. 모든 액션은 실행 후
 * `syncPageDataFromElement()` + `pushSnapshot()`으로 undo/redo 스택에 반영된다.
 *
 * @param options - {@link UseEditorTableActionsOptions}
 * @returns 표 액션 상태 및 콜백 모음
 *
 * @example
 * ```tsx
 * const tableActions = useEditorTableActions({
 *   editManagerRef,
 *   syncPageDataFromElement,
 *   pushSnapshot,
 * });
 * <EditorRibbon
 *   cellBlockActive={tableActions.cellBlockActive}
 *   onInsertRowAbove={tableActions.insertRowAbove}
 *   // ...
 * />
 * ```
 */
export const useEditorTableActions = ({
  editManagerRef,
  selectedTds,
  selectedLayouts,
  syncPageDataFromElement,
  pushSnapshot,
  flushPendingMutations,
  onThreadChanged,
  documentRevision,
}: UseEditorTableActionsOptions): UseEditorTableActionsResult => {
  const [cellBlockActive, setCellBlockActive] = React.useState(false);
  const [canMerge, setCanMerge] = React.useState(false);
  const [canUnmerge, setCanUnmerge] = React.useState(false);
  const [canEqualize, setCanEqualize] = React.useState(false);
  const [selectedCellCount, setSelectedCellCount] = React.useState(0);
  const [rowAutoGrow, setRowAutoGrow] = React.useState(false);
  const [rowHeightMm, setRowHeightMmState] = React.useState(0);
  const [rowMaxHeightMm, setRowMaxHeightMmState] = React.useState(0);
  const [footerRowCount, setFooterRowCountState] = React.useState(0);
  const [rowKeepWithNext, setRowKeepWithNext] = React.useState(false);
  const [rowBreakBefore, setRowBreakBefore] = React.useState(false);
  const [headerRowCount, setHeaderRowCountState] = React.useState(0);
  const structureEditorRef = React.useRef<TableStructureEditor | null>(null);
  const cellSelectionRef = React.useRef<TableCellSelection | null>(null);
  const tableElRef = React.useRef<LayoutTableElement | null>(null);
  const focusCellRef = React.useRef<LayoutTableCellElement | null>(null);
  const selectedTdsRef = React.useRef<readonly LayoutTableCellElement[]>(selectedTds);
  selectedTdsRef.current = selectedTds;
  const selectedLayoutsRef = React.useRef<readonly HTMLElement[]>(selectedLayouts ?? []);
  selectedLayoutsRef.current = selectedLayouts ?? [];

  const syncTableOptionsFromData = React.useCallback(
    (tableEl: LayoutTableElement | null, rowIndex: number | null): void => {
      if (!tableEl) return;
      const tblData = tableEl.data;
      const rowData = rowIndex !== null ? tblData.children?.[rowIndex] : undefined;
      setRowAutoGrow(rowData?.heightMode === 'at-least');
      setRowHeightMmState(rowData?.height ?? 0);
      setRowMaxHeightMmState(rowData?.maxHeight ?? 0);
      setRowKeepWithNext(rowData?.keepWithNext === true);
      setRowBreakBefore(rowData?.breakBefore === 'frame');
      setHeaderRowCountState(tblData.headerRowCount ?? 0);
      setFooterRowCountState(tblData.footerRowCount ?? 0);
    },
    [],
  );

  const syncStateFromSingleCell = React.useCallback(
    (tds: readonly LayoutTableCellElement[]): void => {
      if (tds.length === 0) {
        const containerTable = (() => {
          for (const el of selectedLayoutsRef.current) {
            if (el.localName === 'x-layout-table') return el as LayoutTableElement;
            if (el.localName === 'x-layout-frame') {
              const nested = el.querySelector(':scope > x-layout-table');
              if (nested) return nested as LayoutTableElement;
            }
          }
          return null;
        })();
        structureEditorRef.current = containerTable?.structureEditor ?? null;
        tableElRef.current = containerTable;
        focusCellRef.current = null;
        setCanMerge(false);
        setCanUnmerge(false);
        setCanEqualize(false);
        setSelectedCellCount(0);
        setRowAutoGrow(false);
        setRowHeightMmState(0);
        setRowMaxHeightMmState(0);
        setRowKeepWithNext(false);
        setRowBreakBefore(false);
        setHeaderRowCountState(containerTable?.data.headerRowCount ?? 0);
        setFooterRowCountState(containerTable?.data.footerRowCount ?? 0);
        return;
      }
      const primaryTd = tds[0]!;
      const resolvedFromLayouts = (() => {
        for (const el of selectedLayoutsRef.current) {
          if (el.localName === 'x-layout-table') return el as LayoutTableElement;
          const closestTable = el.closest?.('x-layout-table') as LayoutTableElement | null;
          if (closestTable) return closestTable;
          const nested = el.querySelector?.(':scope > x-layout-table') as LayoutTableElement | null;
          if (nested) return nested;
        }
        return null;
      })();
      const tableEl =
        (primaryTd.closest('x-layout-table') as LayoutTableElement | null) ??
        (tableElRef.current?.isConnected ? tableElRef.current : null) ??
        resolvedFromLayouts;
      const liveTd =
        primaryTd.isConnected === false && tableEl && primaryTd.cellLabel
          ? ((Array.from(tableEl.querySelectorAll?.('x-layout-td') ?? []).find(
              (el) => (el as LayoutTableCellElement).cellLabel === primaryTd.cellLabel,
            ) as LayoutTableCellElement | undefined) ?? primaryTd)
          : primaryTd;
      structureEditorRef.current = tableEl?.structureEditor ?? null;
      tableElRef.current = tableEl;
      focusCellRef.current = liveTd;
      setCanMerge(false);
      setCanEqualize(false);
      setCanUnmerge((liveTd.colspan ?? 1) > 1 || (liveTd.rowspan ?? 1) > 1);
      // 비-블록 상태에서는 사각형 그리드 selection이 없으므로 inner/horizontal/vertical 테두리는 비활성화한다.
      setSelectedCellCount(1);
      if (tableEl) {
        const coord = liveTd.cellLabel ? parseCellLabel(liveTd.cellLabel) : null;
        syncTableOptionsFromData(tableEl, coord?.row ?? null);
      }
    },
    [syncTableOptionsFromData],
  );

  React.useEffect(() => {
    if (!editManagerRef.current) return;
    const manager = editManagerRef.current;
    const handleCellSelectionChange = (event: EditManagerEvent): void => {
      const detail = event.cellSelectionDetail;
      if (!detail) return;
      const active = detail.selection !== null;
      setCellBlockActive(active);
      cellSelectionRef.current = detail.selection;
      if (active && detail.selectedCells.length > 0) {
        const tableEl = detail.selectedCells[0]?.closest('x-layout-table') as
          | LayoutTableElement
          | null;
        structureEditorRef.current = tableEl?.structureEditor ?? null;
        tableElRef.current = tableEl;
        setCanMerge(detail.selection?.mode !== 'single' && detail.selectedCells.length >= 2);
        const focusCell = detail.selectedCells[0];
        const cs = focusCell?.colspan ?? 1;
        const rs = focusCell?.rowspan ?? 1;
        setCanUnmerge(cs > 1 || rs > 1);
        setCanEqualize(detail.selection?.mode === 'range');
        setSelectedCellCount(detail.selectedCells.length);
        focusCellRef.current = focusCell ?? null;
        if (tableEl && detail.selection) {
          syncTableOptionsFromData(tableEl, detail.selection.focus.row);
        }
      } else {
        syncStateFromSingleCell(selectedTdsRef.current);
      }
    };
    const handleExternalTableRefresh = (): void => {
      const tableEl = tableElRef.current;
      if (!tableEl || tableEl.isConnected === false) return;
      const rowIndex =
        cellSelectionRef.current?.focus.row ??
        (focusCellRef.current?.cellLabel
          ? (parseCellLabel(focusCellRef.current.cellLabel)?.row ?? null)
          : null);
      syncTableOptionsFromData(tableEl, rowIndex);
    };
    manager.addEventListener('cellSelectionChange', handleCellSelectionChange);
    manager.addEventListener('framePropertyChange', handleExternalTableRefresh);
    manager.addEventListener('textChange', handleExternalTableRefresh);
    return () => {
      manager.removeEventListener('cellSelectionChange', handleCellSelectionChange);
      manager.removeEventListener('framePropertyChange', handleExternalTableRefresh);
      manager.removeEventListener('textChange', handleExternalTableRefresh);
    };
  }, [editManagerRef, syncStateFromSingleCell, syncTableOptionsFromData]);

  React.useEffect(() => {
    if (cellBlockActive) return;
    syncStateFromSingleCell(selectedTds);
  }, [cellBlockActive, selectedTds, selectedLayouts, syncStateFromSingleCell]);

  React.useEffect(() => {
    if (documentRevision === undefined) return;
    if (cellBlockActive) {
      const tableEl = tableElRef.current;
      if (tableEl && tableEl.isConnected !== false) {
        syncTableOptionsFromData(tableEl, cellSelectionRef.current?.focus.row ?? null);
      }
      return;
    }
    syncStateFromSingleCell(selectedTdsRef.current);
  }, [documentRevision, cellBlockActive, syncStateFromSingleCell, syncTableOptionsFromData]);

  const runWithSnapshot = React.useCallback(
    (fn: (se: TableStructureEditor) => void): void => {
      const se = structureEditorRef.current;
      if (!se) return;
      flushPendingMutations?.();
      const kc = tableElRef.current?.keyboardController;
      const focusLabel = focusCellRef.current?.cellLabel;
      const tempCoord = cellSelectionRef.current === null && kc && focusLabel
        ? parseCellLabel(focusLabel)
        : null;
      if (tempCoord && kc) {
        kc.selection = {
          mode: 'single',
          anchor: tempCoord,
          focus: tempCoord,
          selectMode: 'cell',
        };
        try {
          fn(se);
        } finally {
          kc.selection = null;
        }
      } else {
        fn(se);
      }
      syncPageDataFromElement();
      pushSnapshot();
    },
    [flushPendingMutations, syncPageDataFromElement, pushSnapshot],
  );

  const runWithSelection = React.useCallback(
    (fn: (se: TableStructureEditor, sel: TableCellSelection) => void): void => {
      const se = structureEditorRef.current;
      const sel = cellSelectionRef.current;
      if (!se || !sel) return;
      flushPendingMutations?.();
      fn(se, sel);
      syncPageDataFromElement();
      pushSnapshot();
    },
    [flushPendingMutations, syncPageDataFromElement, pushSnapshot],
  );

  const insertRowAbove = React.useCallback(
    (): void => runWithSnapshot((se) => se.insertRowAbove()),
    [runWithSnapshot],
  );
  const insertRowBelow = React.useCallback(
    (): void => runWithSnapshot((se) => se.insertRowBelow()),
    [runWithSnapshot],
  );
  const insertColLeft = React.useCallback(
    (): void => runWithSnapshot((se) => se.insertColLeft()),
    [runWithSnapshot],
  );
  const insertColRight = React.useCallback(
    (): void => runWithSnapshot((se) => se.insertColRight()),
    [runWithSnapshot],
  );
  const deleteRow = React.useCallback(
    (): void => runWithSnapshot((se) => se.deleteRow()),
    [runWithSnapshot],
  );
  const deleteCol = React.useCallback(
    (): void => runWithSnapshot((se) => se.deleteCol()),
    [runWithSnapshot],
  );
  const merge = React.useCallback(
    (): void => runWithSelection((se, sel) => { if (sel.mode !== 'single') se.mergeCells(sel); }),
    [runWithSelection],
  );
  const unmerge = React.useCallback((): void => {
    const se = structureEditorRef.current;
    if (!se) return;
    const sel = cellSelectionRef.current;
    if (sel) {
      se.unmergeCell(sel.focus);
      syncPageDataFromElement();
      pushSnapshot();
      return;
    }
    const focusLabel = focusCellRef.current?.cellLabel;
    const coord = focusLabel ? parseCellLabel(focusLabel) : null;
    if (!coord) return;
    se.unmergeCell(coord);
    syncPageDataFromElement();
    pushSnapshot();
  }, [syncPageDataFromElement, pushSnapshot]);
  const equalizeColWidth = React.useCallback(
    (): void => runWithSelection((se, sel) => se.equalizeWidth(sel)),
    [runWithSelection],
  );
  const equalizeRowHeight = React.useCallback(
    (): void => runWithSelection((se, sel) => se.equalizeHeight(sel)),
    [runWithSelection],
  );

  /**
   * 표 테두리 주입.
   *
   * 선택된 셀이 여러 개면 영역 면(face) 계산으로 일괄 적용하고,
   * 단일 셀이면 해당 셀의 4면에 직접 적용한다. 적용 후 테이블 데이터를
   * 동기화하고 undo 스냅샷을 push한다.
   *
   * @param side - 테두리 주입 방향
   * @param face - 적용할 면 값 (width 0이면 제거)
   * @returns void
   */
  const applyTableBorder = React.useCallback(
    (side: TableBorderSide, face: TableBorderFaceValue): void => {
      const sel = cellSelectionRef.current;
      const tableEl = tableElRef.current;
      const single = focusCellRef.current;

      if (sel) {
        if (tableEl && (sel.mode !== 'single' || selectedCellCount > 1)) {
          const bounds = resolveSelectionBounds(sel);
          if (applyFaces(tableEl, side, bounds, face)) {
            syncPageDataFromElement();
            pushSnapshot();
          }
          return;
        }
        if (single) {
          applySingleCellBorder(single, side, face);
          syncPageDataFromElement();
          pushSnapshot();
        }
        return;
      }

      const tds = selectedTdsRef.current;
      if (tds.length > 0) {
        for (const td of tds) {
          applySingleCellBorder(td, side, face);
        }
        syncPageDataFromElement();
        pushSnapshot();
      }
    },
    [selectedCellCount, syncPageDataFromElement, pushSnapshot],
  );

  /**
   * 표 대각선 토글.
   *
   * 선택된 셀이 여러 개면 영역 전체 셀에, 단일 셀이면 해당 셀에
   * side 방향 대각선을 토글 적용한다. 다른 방향 대각선은 유지된다.
   *
   * @param side - 대각선 방향 ('tl-br' | 'tr-bl')
   * @param width - 대각선 굵기 (mm)
   * @param color - 대각선 색상 이름
   * @returns void
   */
  const applyTableDiagonalAction = React.useCallback(
    (side: TableDiagonalSide, width: number, color: string | undefined): void => {
      const sel = cellSelectionRef.current;
      const tableEl = tableElRef.current;
      const single = focusCellRef.current;

      if (sel) {
        if (tableEl && (sel.mode !== 'single' || selectedCellCount > 1)) {
          const bounds = resolveSelectionBounds(sel);
          if (applyTableDiagonal(tableEl, bounds, side, width, color)) {
            syncPageDataFromElement();
            pushSnapshot();
          }
          return;
        }
        if (single) {
          applySingleCellDiagonal(single, side, width, color);
          syncPageDataFromElement();
          pushSnapshot();
        }
        return;
      }

      const tds = selectedTdsRef.current;
      if (tds.length > 0) {
        for (const td of tds) {
          applySingleCellDiagonal(td, side, width, color);
        }
        syncPageDataFromElement();
        pushSnapshot();
      }
    },
    [selectedCellCount, syncPageDataFromElement, pushSnapshot],
  );

  const getSelectedRowIndices = React.useCallback((): number[] => {
    const sel = cellSelectionRef.current;
    if (sel) {
      const minRow = Math.min(sel.anchor.row, sel.focus.row);
      const maxRow = Math.max(sel.anchor.row, sel.focus.row);
      const indices: number[] = [];
      for (let r = minRow; r <= maxRow; r++) indices.push(r);
      return indices;
    }
    const rowSet = new Set<number>();
    for (const td of selectedTdsRef.current) {
      if (!td.cellLabel) continue;
      const coord = parseCellLabel(td.cellLabel);
      if (coord) rowSet.add(coord.row);
    }
    return Array.from(rowSet).sort((a, b) => a - b);
  }, []);

  const toggleRowAutoGrow = React.useCallback((): void => {
    const rowIndices = getSelectedRowIndices();
    if (rowIndices.length === 0) return;
    const nextMode = rowAutoGrow ? 'exact' : 'at-least';
    runWithSnapshot((se) => {
      se.setRowOptions(rowIndices, { heightMode: nextMode });
      setRowAutoGrow(nextMode === 'at-least');
    });
  }, [getSelectedRowIndices, rowAutoGrow, runWithSnapshot]);

  const setHeaderRowCount = React.useCallback(
    (count: number): void => {
      const normalized = Math.max(0, Math.floor(count));
      runWithSnapshot((se) => {
        se.setTableOptions({ headerRowCount: normalized });
        setHeaderRowCountState(normalized);
      });
    },
    [runWithSnapshot],
  );

  const setRowHeightMm = React.useCallback(
    (heightMm: number): void => {
      const rowIndices = getSelectedRowIndices();
      if (rowIndices.length === 0 || heightMm <= 0) return;
      runWithSnapshot((se) => {
        se.setRowOptions(rowIndices, { height: heightMm });
        setRowHeightMmState(heightMm);
      });
    },
    [getSelectedRowIndices, runWithSnapshot],
  );

  const setRowMaxHeightMm = React.useCallback(
    (maxHeightMm: number): void => {
      const rowIndices = getSelectedRowIndices();
      if (rowIndices.length === 0) return;
      const normalized = Math.max(0, maxHeightMm);
      runWithSnapshot((se) => {
        se.setRowOptions(rowIndices, { maxHeight: normalized });
        setRowMaxHeightMmState(normalized);
      });
    },
    [getSelectedRowIndices, runWithSnapshot],
  );

  const setFooterRowCount = React.useCallback(
    (count: number): void => {
      const normalized = Math.max(0, Math.floor(count));
      runWithSnapshot((se) => {
        se.setTableOptions({ footerRowCount: normalized });
        setFooterRowCountState(normalized);
      });
    },
    [runWithSnapshot],
  );

  const toggleRowKeepWithNext = React.useCallback((): void => {
    const rowIndices = getSelectedRowIndices();
    if (rowIndices.length === 0) return;
    const next = !rowKeepWithNext;
    runWithSnapshot((se) => {
      se.setRowOptions(rowIndices, { keepWithNext: next });
      setRowKeepWithNext(next);
    });
  }, [getSelectedRowIndices, rowKeepWithNext, runWithSnapshot]);

  const toggleRowBreakBefore = React.useCallback((): void => {
    const rowIndices = getSelectedRowIndices();
    if (rowIndices.length === 0) return;
    const nextMode = rowBreakBefore ? 'auto' : 'frame';
    runWithSnapshot((se) => {
      se.setRowOptions(rowIndices, { breakBefore: nextMode });
      setRowBreakBefore(nextMode === 'frame');
    });
  }, [getSelectedRowIndices, rowBreakBefore, runWithSnapshot]);

  const splitTableToNextFrame = React.useCallback((): void => {
    const resolveTargetTableFrame = (): LayoutFrameElement | null => {
      const currentTable = tableElRef.current;
      if (currentTable && currentTable.isConnected !== false) {
        const outer = currentTable.closest('x-layout-frame') as LayoutFrameElement | null;
        if (outer?.id) return outer;
      }
      for (const el of selectedLayoutsRef.current) {
        if (el.localName === 'x-layout-frame' && el.id && el.querySelector(':scope > x-layout-table')) {
          return el as LayoutFrameElement;
        }
        const outer = el.closest?.('x-layout-table')?.closest('x-layout-frame') as LayoutFrameElement | null;
        if (outer?.id) return outer;
      }
      const focusedOuter = editManagerRef.current?.focusedTextFrame
        ?.closest('x-layout-table')
        ?.closest('x-layout-frame') as LayoutFrameElement | null | undefined;
      return focusedOuter?.id ? focusedOuter : null;
    };

    const frameEl = resolveTargetTableFrame();
    if (!frameEl?.id) return;

    flushPendingMutations?.();
    const result = editManagerRef.current?.splitTableToNextFrame(frameEl, { findEmptyFrame: true });
    if (!result?.linked) return;
    syncPageDataFromElement();
    pushSnapshot();
    onThreadChanged?.();
  }, [editManagerRef, flushPendingMutations, syncPageDataFromElement, pushSnapshot, onThreadChanged]);

  return {
    cellBlockActive,
    canMerge,
    canUnmerge,
    canEqualize,
    insertRowAbove,
    insertRowBelow,
    insertColLeft,
    insertColRight,
    deleteRow,
    deleteCol,
    merge,
    unmerge,
    equalizeColWidth,
    equalizeRowHeight,
    selectedCellCount,
    applyTableBorder,
    applyTableDiagonalAction,
    rowAutoGrow,
    toggleRowAutoGrow,
    headerRowCount,
    setHeaderRowCount,
    rowHeightMm,
    setRowHeightMm,
    rowMaxHeightMm,
    setRowMaxHeightMm,
    footerRowCount,
    setFooterRowCount,
    rowKeepWithNext,
    toggleRowKeepWithNext,
    rowBreakBefore,
    toggleRowBreakBefore,
    splitTableToNextFrame,
  };
};