import * as React from 'react';
import type { EditManager, EditManagerEvent, TableStructureEditor, TableCellSelection } from 'layout-element/react';
import type { LayoutTableElement, LayoutTableCellElement } from 'layout-element';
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
  /** LayoutDocumentElement.data 동기화 콜백. */
  syncPageDataFromElement: () => void;
  /** undo 스택에 현재 상태 push. */
  pushSnapshot: () => void;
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
  syncPageDataFromElement,
  pushSnapshot,
}: UseEditorTableActionsOptions): UseEditorTableActionsResult => {
  const [cellBlockActive, setCellBlockActive] = React.useState(false);
  const [canMerge, setCanMerge] = React.useState(false);
  const [canUnmerge, setCanUnmerge] = React.useState(false);
  const [canEqualize, setCanEqualize] = React.useState(false);
  const [selectedCellCount, setSelectedCellCount] = React.useState(0);
  const [rowAutoGrow, setRowAutoGrow] = React.useState(false);
  const [headerRowCount, setHeaderRowCountState] = React.useState(0);
  const structureEditorRef = React.useRef<TableStructureEditor | null>(null);
  const cellSelectionRef = React.useRef<TableCellSelection | null>(null);
  const tableElRef = React.useRef<LayoutTableElement | null>(null);
  const focusCellRef = React.useRef<LayoutTableCellElement | null>(null);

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
          const focusRow = detail.selection.focus.row;
          const tblData = tableEl.data;
          setRowAutoGrow(tblData.children?.[focusRow]?.heightMode === 'at-least');
          setHeaderRowCountState(tblData.headerRowCount ?? 0);
        }
      } else {
        structureEditorRef.current = null;
        tableElRef.current = null;
        focusCellRef.current = null;
        setCanMerge(false);
        setCanUnmerge(false);
        setCanEqualize(false);
        setSelectedCellCount(0);
        setRowAutoGrow(false);
        setHeaderRowCountState(0);
      }
    };
    manager.addEventListener('cellSelectionChange', handleCellSelectionChange);
    return () => {
      manager.removeEventListener('cellSelectionChange', handleCellSelectionChange);
    };
  }, [editManagerRef]);

  const runWithSnapshot = React.useCallback(
    (fn: (se: TableStructureEditor) => void): void => {
      const se = structureEditorRef.current;
      if (!se) return;
      fn(se);
      syncPageDataFromElement();
      pushSnapshot();
    },
    [syncPageDataFromElement, pushSnapshot],
  );

  const runWithSelection = React.useCallback(
    (fn: (se: TableStructureEditor, sel: TableCellSelection) => void): void => {
      const se = structureEditorRef.current;
      const sel = cellSelectionRef.current;
      if (!se || !sel) return;
      fn(se, sel);
      syncPageDataFromElement();
      pushSnapshot();
    },
    [syncPageDataFromElement, pushSnapshot],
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
  const unmerge = React.useCallback(
    (): void => runWithSelection((se, sel) => se.unmergeCell(sel.focus)),
    [runWithSelection],
  );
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
      if (!sel) return;
      const tableEl = tableElRef.current;
      const single = focusCellRef.current;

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
      if (!sel) return;
      const tableEl = tableElRef.current;
      const single = focusCellRef.current;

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
    },
    [selectedCellCount, syncPageDataFromElement, pushSnapshot],
  );

  const toggleRowAutoGrow = React.useCallback((): void => {
    const sel = cellSelectionRef.current;
    if (!sel) return;
    const minRow = Math.min(sel.anchor.row, sel.focus.row);
    const maxRow = Math.max(sel.anchor.row, sel.focus.row);
    const rowIndices: number[] = [];
    for (let r = minRow; r <= maxRow; r++) rowIndices.push(r);
    const nextMode = rowAutoGrow ? 'exact' : 'at-least';
    runWithSnapshot((se) => {
      se.setRowOptions(rowIndices, { heightMode: nextMode });
      setRowAutoGrow(nextMode === 'at-least');
    });
  }, [rowAutoGrow, runWithSnapshot]);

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
  };
};