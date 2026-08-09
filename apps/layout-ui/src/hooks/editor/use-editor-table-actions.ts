import * as React from 'react';
import type { EditManager, EditManagerEvent } from 'layout-element/react';
import type { TableStructureEditor, TableCellSelection } from 'layout-element/react';

type UseEditorTableActionsOptions = {
  /** EditManager ref — cellSelectionChange 이벤트 구독용. */
  editManagerRef: React.RefObject<EditManager | null>;
  /** LayoutDocumentElement.data 동기화 콜백. */
  syncDocumentDataFromElement: () => void;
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
};

/**
 * 표 셀 블록(F5/F7/F8) 선택 상태를 추적하고 행/열 삽입/삭제, 병합/분할,
 * 균등분할 액션을 제공하는 훅.
 *
 * `cellSelectionChange` EditManager 이벤트를 구독하여 셀 블록 활성 여부,
 * 병합/분할/균등분할 가능 여부를 갱신한다. 모든 액션은 실행 후
 * `syncDocumentDataFromElement()` + `pushSnapshot()`으로 undo/redo 스택에 반영된다.
 *
 * @param options - {@link UseEditorTableActionsOptions}
 * @returns 표 액션 상태 및 콜백 모음
 *
 * @example
 * ```tsx
 * const tableActions = useEditorTableActions({
 *   editManagerRef,
 *   syncDocumentDataFromElement,
 *   pushSnapshot,
 * });
 * <EditorToolbar
 *   cellBlockActive={tableActions.cellBlockActive}
 *   onInsertRowAbove={tableActions.insertRowAbove}
 *   // ...
 * />
 * ```
 */
export const useEditorTableActions = ({
  editManagerRef,
  syncDocumentDataFromElement,
  pushSnapshot,
}: UseEditorTableActionsOptions): UseEditorTableActionsResult => {
  const [cellBlockActive, setCellBlockActive] = React.useState(false);
  const [canMerge, setCanMerge] = React.useState(false);
  const [canUnmerge, setCanUnmerge] = React.useState(false);
  const [canEqualize, setCanEqualize] = React.useState(false);
  const structureEditorRef = React.useRef<TableStructureEditor | null>(null);
  const cellSelectionRef = React.useRef<TableCellSelection | null>(null);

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
          | { structureEditor: TableStructureEditor | null }
          | null;
        structureEditorRef.current = tableEl?.structureEditor ?? null;
        setCanMerge(detail.selection?.mode !== 'single' && detail.selectedCells.length >= 2);
        const focusCell = detail.selectedCells[0];
        const cs = focusCell?.colspan ?? 1;
        const rs = focusCell?.rowspan ?? 1;
        setCanUnmerge(cs > 1 || rs > 1);
        setCanEqualize(detail.selection?.mode === 'range');
      } else {
        structureEditorRef.current = null;
        setCanMerge(false);
        setCanUnmerge(false);
        setCanEqualize(false);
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
      syncDocumentDataFromElement();
      pushSnapshot();
    },
    [syncDocumentDataFromElement, pushSnapshot],
  );

  const runWithSelection = React.useCallback(
    (fn: (se: TableStructureEditor, sel: TableCellSelection) => void): void => {
      const se = structureEditorRef.current;
      const sel = cellSelectionRef.current;
      if (!se || !sel) return;
      fn(se, sel);
      syncDocumentDataFromElement();
      pushSnapshot();
    },
    [syncDocumentDataFromElement, pushSnapshot],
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
  };
};