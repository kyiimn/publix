import * as React from 'react';
import type { EditManager, LayoutElement } from 'layout-element/react';
import type { TextStyle, ParagraphStyle } from 'layout-element/react';
import type { ColumnSetting } from '@/components/editor/column-setting';
import { resolveParagraphsFromLayouts } from '@/components/editor/column-setting';
import type { ZIndexOrder } from '@/components/editor/editor-toolbar';
import type { PartialBoxStyle } from '@/components/editor/popover/box-style-popover';
import type { PartialImageStyle } from '@/components/editor/popover/image-style-popover';
import type { PartialTdStyle } from '@/components/editor/popover/td-style-popover';
import type { LayoutTableCellElement } from 'layout-element';
import {
  pickDefined,
  recomputeSelectionTextStyle,
  recomputeSelectionParagraphStyle,
  recomputeSelectionColumnSetting,
  computeSelectionBoxStyle,
  computeSelectionImageStyle,
  applyPopoverColumnSetting,
  applyPopoverBoxStyle,
  applyPopoverImageStyle,
  applyPopoverTdStyle,
  computeSelectionTdStyle,
  resolveTdsFromLayouts,
  applyZIndexOrderChange,
} from '@/components/editor/layout-editor-utils';

type UseEditorPopoverHandlersOptions = {
  /** 현재 선택된 레이아웃 요소 배열. */
  selectedLayouts: readonly LayoutElement[];
  /** EditManager ref — 텍스트/문단 스타일 주입(`applyTextStyle`) 위임용. */
  editManagerRef: React.RefObject<EditManager | null>;
  /** LayoutDocumentElement.data 동기화 콜백. */
  syncDocumentDataFromElement: () => void;
  /** undo/redo 히스토리에 스냅샷을 push하는 콜백. */
  pushSnapshot: () => void;
  /** selectionBoxStyle 갱신 콜백 (z-index/role/priority 변경 후 동기화). */
  recomputeSelectionBoxStyle: (layouts: readonly LayoutElement[]) => void;
  /** selectionImageStyle 갱신 콜백. */
  recomputeSelectionImageStyle: (layouts: readonly LayoutElement[]) => void;
  /** selectionTextStyle 갱신 setter. */
  setSelectionTextStyle: (value: Partial<TextStyle> | undefined) => void;
  /** selectionParagraphStyle 갱신 setter. */
  setSelectionParagraphStyle: (value: Partial<ParagraphStyle> | undefined) => void;
  /** selectionColumnSetting 갱신 setter. */
  setSelectionColumnSetting: (value: ColumnSetting | undefined) => void;
  /** selectionEditableWidth 갱신 setter. */
  setSelectionEditableWidth: (value: number | undefined) => void;
  /** selectionBoxStyle 갱신 setter. */
  setSelectionBoxStyle: (value: PartialBoxStyle | undefined) => void;
  /** selectionImageStyle 갱신 setter. */
  setSelectionImageStyle: (value: PartialImageStyle | undefined) => void;
  /** 선택된 TD 배열. */
  selectedTds: readonly LayoutTableCellElement[];
  /** selectionTdStyle 갱신 setter. */
  setSelectionTdStyle: (value: PartialTdStyle | undefined) => void;
};

export type UseEditorPopoverHandlersResult = {
  /** Popover에서 텍스트 스타일 변경 시 호출. */
  handlePopoverTextStyleChange: (partial: Partial<TextStyle>) => void;
  /** Popover에서 단락 스타일 변경 시 호출. */
  handlePopoverParagraphStyleChange: (partial: Partial<ParagraphStyle>) => void;
  /** Popover에서 단 설정 변경 시 호출. */
  handlePopoverColumnSettingChange: (setting: ColumnSetting) => void;
  /** Popover에서 박스 스타일 변경 시 호출. */
  handlePopoverBoxStyleChange: (partial: PartialBoxStyle) => void;
  /** 상단 툴바에서 z-index 순서 변경 시 호출. */
  handleZIndexOrderChange: (order: ZIndexOrder) => void;
  /** Popover에서 이미지 스타일 변경 시 호출. */
  handlePopoverImageStyleChange: (partial: PartialImageStyle) => void;
  /** Popover에서 TD 스타일 변경 시 호출. */
  handlePopoverTdStyleChange: (partial: PartialTdStyle) => void;
};

/**
 * Popover/툴바에서 발생한 스타일 변경을 선택된 요소에 적용하고
 * selection 파생 상태를 갱신하는 핸들러들을 묶은 훅.
 *
 * - 텍스트/단락/단/박스/이미지 스타일 변경 적용
 * - z-index 순서 변경 (형제 박스 기준)
 * - 적용 후 selection 파생 상태를 재계산하여 Popover UI에 반영
 *
 * @param options - {@link UseEditorPopoverHandlersOptions}
 * @returns popover/툴바 change 핸들러 모음
 *
 * @example
 * ```tsx
 * const handlers = useEditorPopoverHandlers({
 *   selectedLayouts,
 *   syncDocumentDataFromElement,
 *   pushSnapshot,
 *   recomputeSelectionBoxStyle,
 *   recomputeSelectionImageStyle,
 *   setSelectionTextStyle,
 *   setSelectionParagraphStyle,
 *   setSelectionColumnSetting,
 *   setSelectionEditableWidth,
 *   setSelectionBoxStyle,
 *   setSelectionImageStyle,
 *   selectedTds,
 *   setSelectionTdStyle,
 * });
 * // <EditorToolbar onTextStyleChange={handlers.handlePopoverTextStyleChange} />
 * ```
 */
export const useEditorPopoverHandlers = ({
  selectedLayouts,
  editManagerRef,
  syncDocumentDataFromElement,
  pushSnapshot,
  recomputeSelectionBoxStyle,
  recomputeSelectionImageStyle,
  setSelectionTextStyle,
  setSelectionParagraphStyle,
  setSelectionColumnSetting,
  setSelectionEditableWidth,
  setSelectionBoxStyle,
  setSelectionImageStyle,
  selectedTds,
  setSelectionTdStyle,
}: UseEditorPopoverHandlersOptions): UseEditorPopoverHandlersResult => {
  const handlePopoverTextStyleChange = React.useCallback(
    (partial: Partial<TextStyle>): void => {
      const manager = editManagerRef.current;
      if (!manager) return;
      const textPatch = pickDefined(partial);
      if (Object.keys(textPatch).length < 1) return;
      manager.applyTextStyle(textPatch);
      syncDocumentDataFromElement();
      pushSnapshot();
      setSelectionTextStyle(recomputeSelectionTextStyle(resolveParagraphsFromLayouts(selectedLayouts)));
    },
    [editManagerRef, selectedLayouts, syncDocumentDataFromElement, pushSnapshot, setSelectionTextStyle],
  );

  const handlePopoverParagraphStyleChange = React.useCallback(
    (partial: Partial<ParagraphStyle>): void => {
      const manager = editManagerRef.current;
      if (!manager) return;
      const paragraphPatch = pickDefined(partial);
      if (Object.keys(paragraphPatch).length < 1) return;
      manager.applyTextStyle({}, paragraphPatch);
      syncDocumentDataFromElement();
      pushSnapshot();
      setSelectionParagraphStyle(recomputeSelectionParagraphStyle(resolveParagraphsFromLayouts(selectedLayouts)));
    },
    [editManagerRef, selectedLayouts, syncDocumentDataFromElement, pushSnapshot, setSelectionParagraphStyle],
  );

  const handlePopoverColumnSettingChange = React.useCallback(
    (setting: ColumnSetting): void => {
      const paragraphLayouts = resolveParagraphsFromLayouts(selectedLayouts);
      if (paragraphLayouts.length < 1) return;
      applyPopoverColumnSetting(paragraphLayouts, setting);
      syncDocumentDataFromElement();
      pushSnapshot();
      const next = recomputeSelectionColumnSetting(paragraphLayouts);
      setSelectionColumnSetting(next.setting);
      setSelectionEditableWidth(next.editableWidth);
    },
    [selectedLayouts, syncDocumentDataFromElement, pushSnapshot, setSelectionColumnSetting, setSelectionEditableWidth],
  );

  const handlePopoverBoxStyleChange = React.useCallback(
    (partial: PartialBoxStyle): void => {
      if (selectedLayouts.length < 1) return;
      applyPopoverBoxStyle(selectedLayouts, partial);
      syncDocumentDataFromElement();
      pushSnapshot();
      recomputeSelectionBoxStyle(selectedLayouts);
    },
    [selectedLayouts, syncDocumentDataFromElement, pushSnapshot, recomputeSelectionBoxStyle],
  );

  const handleZIndexOrderChange = React.useCallback(
    (order: ZIndexOrder): void => {
      if (selectedLayouts.length < 1) return;
      applyZIndexOrderChange(selectedLayouts, order);
      syncDocumentDataFromElement();
      pushSnapshot();
      recomputeSelectionBoxStyle(selectedLayouts);
    },
    [selectedLayouts, syncDocumentDataFromElement, pushSnapshot, recomputeSelectionBoxStyle],
  );

  const handlePopoverImageStyleChange = React.useCallback(
    (partial: PartialImageStyle): void => {
      if (selectedLayouts.length < 1) return;
      applyPopoverImageStyle(selectedLayouts, partial);
      syncDocumentDataFromElement();
      pushSnapshot();
      recomputeSelectionImageStyle(selectedLayouts);
    },
    [selectedLayouts, syncDocumentDataFromElement, pushSnapshot, recomputeSelectionImageStyle],
  );

  const handlePopoverTdStyleChange = React.useCallback(
    (partial: PartialTdStyle): void => {
      if (selectedTds.length < 1) return;
      applyPopoverTdStyle(selectedTds, partial);
      syncDocumentDataFromElement();
      pushSnapshot();
      setSelectionTdStyle(computeSelectionTdStyle(resolveTdsFromLayouts(selectedLayouts)));
    },
    [selectedTds, selectedLayouts, syncDocumentDataFromElement, pushSnapshot, setSelectionTdStyle],
  );

  return {
    handlePopoverTextStyleChange,
    handlePopoverParagraphStyleChange,
    handlePopoverColumnSettingChange,
    handlePopoverBoxStyleChange,
    handleZIndexOrderChange,
    handlePopoverImageStyleChange,
    handlePopoverTdStyleChange,
  };
};