import * as React from 'react';
import type { EditManager, EditManagerEvent, LayoutElement } from 'layout-element/react';
import type { TextStyle, ParagraphStyle } from 'layout-element/react';
import type { ColumnSetting } from '@/components/editor/column-setting';
import { resolveParagraphsFromLayouts } from '@/components/editor/column-setting';
import type { PartialBoxStyle } from '@/components/editor/popover/box-style-dialog';
import type { PartialImageStyle } from '@/components/editor/popover/image-style-dialog';
import type { PartialTdStyle } from '@/components/editor/popover/td-style-dialog';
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

/**
 * 두 부분 스타일 객체를 필드 단위로 비교한다.
 * 커서 이동마다 발화하는 `styleChange` 이벤트에서 동일 값 재렌더를 막기 위함이다.
 *
 * @param a - 이전 부분 스타일 (undefined 가능)
 * @param b - 새 부분 스타일 (undefined 가능)
 * @returns 모든 필드가 동등하면 true (undefined === undefined 포함)
 */
const shallowEqualStyle = (
  a: Record<string, unknown> | undefined,
  b: Record<string, unknown> | undefined,
): boolean => {
  if (a === b) return true;
  if (!a || !b) return false;
  const aKeys = Object.keys(a);
  if (aKeys.length !== Object.keys(b).length) return false;
  return aKeys.every((key) => a[key] === b[key]);
};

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
  recomputeSelectionTdStyle: (layouts: readonly LayoutElement[]) => void;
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

    /**
     * 텍스트 편집 포커스 중에는 런(인라인) 스타일이 커서/selection 위치를
     * 따라가므로, 서브모듈이 계산한 유효 스타일 페이로드를 그대로 채택한다.
     * 커서 이동마다 발화하므로 동일 값 재렌더를 shallow 비교로 스킵한다.
     *
     * pending 스타일이 설정되어 있으면 커서 위치 유효 스타일 대신 pending을
     * 유지한다 — pending이 활성인 동안 툴바 표시는 사용자가 설정한 값이며,
     * 타이핑 직후의 styleChange(커서 위치 기반)가 pending 표시를 덮어쓰면
     * "수정 후 타이핑하면 최초 값으로 돌아가는" 증상이 된다.
     *
     * 예외: `event.pendingStyle`이 정의된 styleChange(커서 상태 pending 토글
     * 단축키 경로)는 pending 표시를 **새 pending 값으로 갱신**한다 — pending
     * 토글 자체가 툴바 표시 변경의 목적이므로 유지 로직을 우회한다.
     */
    const handleStyleChange = (event: EditManagerEvent): void => {
      if (event.pendingStyle !== undefined) {
        setSelectionTextStyle((prev) =>
          shallowEqualStyle(prev, event.pendingStyle as Partial<TextStyle>) ? prev : event.pendingStyle as Partial<TextStyle>,
        );
        return;
      }
      if (manager.pendingNextStyle !== undefined) return;
      const style = event.style;
      if (!style) return;
      setSelectionTextStyle((prev) =>
        shallowEqualStyle(prev, style.textStyle) ? prev : style.textStyle,
      );
      setSelectionParagraphStyle((prev) =>
        shallowEqualStyle(prev, style.paragraphStyle) ? prev : style.paragraphStyle,
      );
    };

    /**
     * 포커스가 사라지면 런 기반 표시는 무효가 된다 — 선택 상태를
     * layoutSelectionChange 경로와 동일한 paragraph 기준 계산으로 되돌린다.
     */
    const handleFocusChange = (): void => {
      if (manager.focusedParagraph) return;
      const paragraphLayouts = resolveParagraphsFromLayouts(selectedLayoutsRef.current);
      if (paragraphLayouts.length < 1) {
        setSelectionTextStyle(undefined);
        setSelectionParagraphStyle(undefined);
      } else {
        setSelectionTextStyle(recomputeSelectionTextStyle(paragraphLayouts));
        setSelectionParagraphStyle(recomputeSelectionParagraphStyle(paragraphLayouts));
      }
    };

    manager.addEventListener('styleChange', handleStyleChange);
    manager.addEventListener('focusChange', handleFocusChange);
    return () => {
      manager.removeEventListener('styleChange', handleStyleChange);
      manager.removeEventListener('focusChange', handleFocusChange);
    };
  }, [editManagerRef]);

  /**
   * 이미지 편집 모드에서 드래그/리사이즈/속성 변경 시 선택된 이미지의
   * 스타일을 재계산한다. 이벤트가 발생하면 현재 선택된 레이아웃에서
   * 이미지 스타일을 다시 추출하여 툴바에 반영한다.
   */
  React.useEffect(() => {
    if (!editManagerRef.current) return;
    const manager = editManagerRef.current;

    const handleImageStyleUpdate = (): void => {
      const layouts = selectedLayoutsRef.current;
      if (layouts.length < 1) {
        setSelectionImageStyle(undefined);
      } else {
        recomputeSelectionImageStyle(layouts);
      }
    };

    manager.addEventListener('imageMove', handleImageStyleUpdate);
    manager.addEventListener('imageResize', handleImageStyleUpdate);
    manager.addEventListener('imagePropertyChange', handleImageStyleUpdate);
    return () => {
      manager.removeEventListener('imageMove', handleImageStyleUpdate);
      manager.removeEventListener('imageResize', handleImageStyleUpdate);
      manager.removeEventListener('imagePropertyChange', handleImageStyleUpdate);
    };
  }, [editManagerRef, recomputeSelectionImageStyle]);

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
    recomputeSelectionTdStyle,
  };
};