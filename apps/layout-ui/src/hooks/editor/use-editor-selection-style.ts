import * as React from 'react';
import type { EditManager, EditManagerEvent } from 'layout-element/react';
import type { LayoutBoxElement } from 'layout-element';
import type { TextStyle, ParagraphStyle } from 'layout-element/react';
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
  selectedLayouts: readonly LayoutBoxElement[];
  setSelectedLayouts: React.Dispatch<React.SetStateAction<readonly LayoutBoxElement[]>>;
  selectedLayoutsRef: React.RefObject<readonly LayoutBoxElement[]>;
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
  recomputeSelectionBoxStyle: (layouts: readonly LayoutBoxElement[]) => void;
  recomputeSelectionImageStyle: (layouts: readonly LayoutBoxElement[]) => void;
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
  const [selectedLayouts, setSelectedLayouts] = React.useState<readonly LayoutBoxElement[]>([]);
  const selectedLayoutsRef = React.useRef<readonly LayoutBoxElement[]>(selectedLayouts);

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

  const recomputeSelectionBoxStyle = React.useCallback(
    (layouts: readonly LayoutBoxElement[]): void => {
      setSelectionBoxStyle(computeSelectionBoxStyle(layouts));
    },
    [],
  );

  const recomputeSelectionImageStyle = React.useCallback(
    (layouts: readonly LayoutBoxElement[]): void => {
      setSelectionImageStyle(computeSelectionImageStyle(layouts));
    },
    [],
  );

  const recomputeSelectionTdStyle = React.useCallback(
    (layouts: readonly LayoutBoxElement[]): void => {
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
  };
};