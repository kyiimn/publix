import * as React from 'react';
import type { EditManager, EditManagerEvent, LayoutElement } from 'layout-element/react';
import type { TextStyle, ParagraphStyle } from 'layout-element/react';
import type { TableStructureEditor, TableCellSelection } from 'layout-element/react';
import type { ColumnSetting } from '@/components/editor/column-setting';
import { resolveParagraphsFromLayouts } from '@/components/editor/column-setting';
import type { PartialBoxStyle } from '@/components/editor/box-style-popover';
import type { PartialImageStyle } from '@/components/editor/image-style-popover';
import type { PartialTdStyle } from '@/components/editor/td-style-popover';
import type { LayoutTableCellElement } from 'layout-element';
import {
  recomputeSelectionTextStyle,
  recomputeSelectionParagraphStyle,
  recomputeSelectionColumnSetting,
  computeSelectionBoxStyle,
  computeSelectionImageStyle,
  computeSelectionTdStyle,
  resolveTdsFromLayouts,
} from '@/components/editor/layout-editor-utils';

type UseEditorSelectionStyleOptions = {
  /** EditManager ref — 이벤트 구독용. */
  editManagerRef: React.RefObject<EditManager | null>;
};

export type UseEditorSelectionStyleResult = {
  selectedLayouts: readonly LayoutElement[];
  setSelectedLayouts: React.Dispatch<React.SetStateAction<readonly LayoutElement[]>>;
  selectedLayoutsRef: React.RefObject<readonly LayoutElement[]>;
  selectionTextStyle: Partial<TextStyle> | undefined;
  selectionParagraphStyle: Partial<ParagraphStyle> | undefined;
  selectionColumnSetting: ColumnSetting | undefined;
  selectionEditableWidth: number | undefined;
  selectionBoxStyle: PartialBoxStyle | undefined;
  selectionImageStyle: PartialImageStyle | undefined;
  selectionTdStyle: PartialTdStyle | undefined;
  selectedTds: readonly LayoutTableCellElement[];
  setSelectionBoxStyle: React.Dispatch<React.SetStateAction<PartialBoxStyle | undefined>>;
  setSelectionImageStyle: React.Dispatch<React.SetStateAction<PartialImageStyle | undefined>>;
  setSelectionTdStyle: React.Dispatch<React.SetStateAction<PartialTdStyle | undefined>>;
  setSelectionTextStyle: React.Dispatch<React.SetStateAction<Partial<TextStyle> | undefined>>;
  setSelectionParagraphStyle: React.Dispatch<React.SetStateAction<Partial<ParagraphStyle> | undefined>>;
  setSelectionColumnSetting: React.Dispatch<React.SetStateAction<ColumnSetting | undefined>>;
  setSelectionEditableWidth: React.Dispatch<React.SetStateAction<number | undefined>>;
  recomputeSelectionBoxStyle: (layouts: readonly LayoutElement[]) => void;
  recomputeSelectionImageStyle: (layouts: readonly LayoutElement[]) => void;
  /** 셀 블록(F5/F7/F8) 활성 여부. `cellSelectionChange` 이벤트로 추적. */
  cellBlockActive: boolean;
  /** 현재 셀 블록이 속한 테이블의 TableStructureEditor. 셀 블록 비활성 시 null. */
  tableStructureEditorRef: React.RefObject<TableStructureEditor | null>;
  /** 셀 병합 가능 여부. range/all 모드에서 2개 이상 셀 선택 시 true. */
  canMerge: boolean;
  /** 셀 분할 가능 여부. 포커스 셀의 colspan/rowspan > 1일 때 true. */
  canUnmerge: boolean;
  /** 현재 셀 블록 선택 상태. merge/unmerge 시 필요. 셀 블록 비활성 시 null. */
  tableCellSelectionRef: React.RefObject<TableCellSelection | null>;
};

/**
 * EditManager의 `layoutSelectionChange` 이벤트를 구독하여 선택된 요소에서
 * 파생되는 스타일 상태(text/paragraph/column/box/image)를 관리하는 훅.
 *
 * - 단락 선택 → text/paragraph/column 스타일 갱신
 * - 박스 선택 → box/image 스타일 갱신
 * - 선택 해제 → 모든 스타일 undefined
 *
 * @param options - {@link UseEditorSelectionStyleOptions}
 * @returns 선택 파생 스타일 상태와 갱신 함수
 *
 * @example
 * ```tsx
 * const sel = useEditorSelectionStyle({ editManagerRef });
 * // EditorToolbar에 sel.selectionBoxStyle, sel.selectionTextStyle 등 전달
 * ```
 */
export const useEditorSelectionStyle = ({
  editManagerRef,
}: UseEditorSelectionStyleOptions): UseEditorSelectionStyleResult => {
  const [selectedLayouts, setSelectedLayouts] = React.useState<readonly LayoutElement[]>([]);
  const selectedLayoutsRef = React.useRef<readonly LayoutElement[]>(selectedLayouts);

  /**
   * EditManager.currentStyle 기반으로 Popover에 전달할 선택 스타일.
   * 텍스트 편집 포커스가 없으면 null → undefined로 변환하여 Popover 비활성화.
   */
  const [selectionTextStyle, setSelectionTextStyle] = React.useState<Partial<TextStyle> | undefined>(undefined);
  const [selectionParagraphStyle, setSelectionParagraphStyle] = React.useState<Partial<ParagraphStyle> | undefined>(undefined);
  /**
   * Selection-derived column setting for the selected paragraphs.
   * `undefined` when no paragraph is selected (popover disabled).
   * When multiple paragraphs with differing column/gap are selected,
   * conflicting fields resolve to a single representative (first paragraph)
   * — the popover still edits all of them together.
   */
  const [selectionColumnSetting, setSelectionColumnSetting] = React.useState<ColumnSetting | undefined>(undefined);
  /**
   * Editable inner width (mm) of the box that contains the first selected
   * paragraph. Drives the column-setting popover's width math.
   */
  const [selectionEditableWidth, setSelectionEditableWidth] = React.useState<number | undefined>(undefined);

  /**
   * Selection-derived box style for the selected boxes.
   * `undefined` when no box is selected (popover disabled).
   * When multiple boxes with differing values are selected,
   * conflicting fields resolve to `undefined` (mixed display).
   */
  const [selectionBoxStyle, setSelectionBoxStyle] = React.useState<PartialBoxStyle | undefined>(undefined);

  const [selectionImageStyle, setSelectionImageStyle] = React.useState<PartialImageStyle | undefined>(undefined);

  const [selectionTdStyle, setSelectionTdStyle] = React.useState<PartialTdStyle | undefined>(undefined);
  const [selectedTds, setSelectedTds] = React.useState<readonly LayoutTableCellElement[]>([]);
  const [cellBlockActive, setCellBlockActive] = React.useState(false);
  const [canMerge, setCanMerge] = React.useState(false);
  const [canUnmerge, setCanUnmerge] = React.useState(false);
  const tableStructureEditorRef = React.useRef<TableStructureEditor | null>(null);
  const tableCellSelectionRef = React.useRef<TableCellSelection | null>(null);

  const recomputeSelectionBoxStyle = React.useCallback(
    (layouts: readonly LayoutElement[]): void => {
      setSelectionBoxStyle(computeSelectionBoxStyle(layouts));
    },
    [],
  );

  const recomputeSelectionImageStyle = React.useCallback(
    (layouts: readonly LayoutElement[]): void => {
      setSelectionImageStyle(computeSelectionImageStyle(layouts));
    },
    [],
  );

  const recomputeSelectionTdStyle = React.useCallback(
    (layouts: readonly LayoutElement[]): void => {
      const tds = resolveTdsFromLayouts(layouts);
      setSelectedTds(tds);
      setSelectionTdStyle(computeSelectionTdStyle(tds));
    },
    [],
  );

  React.useEffect(() => {
    selectedLayoutsRef.current = selectedLayouts;
  }, [selectedLayouts]);

  React.useEffect(() => {
    if (!editManagerRef.current) return;
    const manager = editManagerRef.current;
    const handleLayoutSelectionChange = (event: EditManagerEvent): void => {
      const layouts = event.selectedLayouts ?? [];
      setSelectedLayouts(layouts);

      const paragraphLayouts = resolveParagraphsFromLayouts(layouts);
      if (paragraphLayouts.length < 1) {
        setSelectionTextStyle(undefined);
        setSelectionParagraphStyle(undefined);
        setSelectionColumnSetting(undefined);
        setSelectionEditableWidth(undefined);
      } else {
        const nextTextStyle = recomputeSelectionTextStyle(paragraphLayouts);
        const nextParagraphStyle = recomputeSelectionParagraphStyle(paragraphLayouts);
        const { setting: nextColumnSetting, editableWidth: nextEditableWidth } =
          recomputeSelectionColumnSetting(paragraphLayouts);

        setSelectionTextStyle(nextTextStyle);
        setSelectionParagraphStyle(nextParagraphStyle);
        setSelectionColumnSetting(nextColumnSetting);
        setSelectionEditableWidth(nextEditableWidth);
      }

      if (layouts.length < 1) {
        setSelectionBoxStyle(undefined);
        setSelectionImageStyle(undefined);
        setSelectedTds([]);
        setSelectionTdStyle(undefined);
      } else {
        recomputeSelectionBoxStyle(layouts);
        recomputeSelectionImageStyle(layouts);
        recomputeSelectionTdStyle(layouts);
      }
    };
    manager.addEventListener('layoutSelectionChange', handleLayoutSelectionChange);
    return () => {
      manager.removeEventListener('layoutSelectionChange', handleLayoutSelectionChange);
    };
  }, [editManagerRef, recomputeSelectionBoxStyle, recomputeSelectionImageStyle, recomputeSelectionTdStyle]);

  React.useEffect(() => {
    if (!editManagerRef.current) return;
    const manager = editManagerRef.current;
    const handleCellSelectionChange = (event: EditManagerEvent): void => {
      const detail = event.cellSelectionDetail;
      if (!detail) return;
      const active = detail.selection !== null;
      setCellBlockActive(active);
      tableCellSelectionRef.current = detail.selection;
      if (active && detail.selectedCells.length > 0) {
        const tableEl = detail.selectedCells[0]?.closest('x-layout-table') as
          | { structureEditor: TableStructureEditor | null }
          | null;
        tableStructureEditorRef.current = tableEl?.structureEditor ?? null;
        setCanMerge(detail.selection?.mode !== 'single' && detail.selectedCells.length >= 2);
        const focusCell = detail.selectedCells[0];
        const cs = focusCell?.colspan ?? 1;
        const rs = focusCell?.rowspan ?? 1;
        setCanUnmerge(cs > 1 || rs > 1);
      } else {
        tableStructureEditorRef.current = null;
        setCanMerge(false);
        setCanUnmerge(false);
      }
    };
    manager.addEventListener('cellSelectionChange', handleCellSelectionChange);
    return () => {
      manager.removeEventListener('cellSelectionChange', handleCellSelectionChange);
    };
  }, [editManagerRef]);

  return {
    selectedLayouts,
    setSelectedLayouts,
    selectedLayoutsRef,
    selectionTextStyle,
    selectionParagraphStyle,
    selectionColumnSetting,
    selectionEditableWidth,
    selectionBoxStyle,
    selectionImageStyle,
    selectionTdStyle,
    selectedTds,
    setSelectionBoxStyle,
    setSelectionImageStyle,
    setSelectionTdStyle,
    setSelectionTextStyle,
    setSelectionParagraphStyle,
    setSelectionColumnSetting,
    setSelectionEditableWidth,
    recomputeSelectionBoxStyle,
    recomputeSelectionImageStyle,
    cellBlockActive,
    tableStructureEditorRef,
    canMerge,
    canUnmerge,
    tableCellSelectionRef,
  };
};