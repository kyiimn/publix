import * as React from 'react';
import type { EditManager, EditManagerEvent, LayoutElement, TextStyle, ParagraphStyle } from 'layout-element/react';
import {
  resolveTextFramesFromLayouts,
  recomputeSelectionTextStyle,
  recomputeSelectionParagraphStyle,
  recomputeSelectionStyleName,
  recomputeSelectionColumnSetting,
  computeSelectionFrameStyle,
  computeSelectionImageStyle,
  computeSelectionTdStyle,
  resolveTdsFromLayouts,
  type ColumnSetting,
} from '../components';
import type { PartialFrameStyle } from '../components/frame';
import type { PartialImageStyle, PartialTdStyle } from '../components/dialog';
import type { LayoutTableCellElement, LayoutTextFrameElement } from 'layout-element';

const hasActiveNoteSelection = (
  noteSel: { start: number; end: number } | null | undefined,
): boolean => noteSel !== null && noteSel !== undefined && noteSel.start !== noteSel.end;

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
  selectionStyleName: string | null | undefined;
  selectionStyleNameMixed: boolean;
  selectionStyleNameOverride: boolean;
  selectionCharacterStyleName: string | null | undefined;
  selectionCharacterStyleNameMixed: boolean;
  selectionCharacterStyleNameOverride: boolean;
  hasTextSelection: boolean;
  noteFocused: boolean;
  selectionColumnSetting: ColumnSetting | undefined;
  selectionEditableWidth: number | undefined;
  selectionFrameStyle: PartialFrameStyle | undefined;
  selectionImageStyle: PartialImageStyle | undefined;
  selectionTdStyle: PartialTdStyle | undefined;
  selectedTds: readonly LayoutTableCellElement[];
  setSelectionFrameStyle: React.Dispatch<React.SetStateAction<PartialFrameStyle | undefined>>;
  setSelectionImageStyle: React.Dispatch<React.SetStateAction<PartialImageStyle | undefined>>;
  setSelectionTdStyle: React.Dispatch<React.SetStateAction<PartialTdStyle | undefined>>;
  setSelectionTextStyle: React.Dispatch<React.SetStateAction<Partial<TextStyle> | undefined>>;
  setSelectionParagraphStyle: React.Dispatch<React.SetStateAction<Partial<ParagraphStyle> | undefined>>;
  setSelectionColumnSetting: React.Dispatch<React.SetStateAction<ColumnSetting | undefined>>;
  setSelectionEditableWidth: React.Dispatch<React.SetStateAction<number | undefined>>;
  recomputeSelectionFrameStyle: (layouts: readonly LayoutElement[]) => void;
  recomputeSelectionImageStyle: (layouts: readonly LayoutElement[]) => void;
  recomputeSelectionTdStyle: (layouts: readonly LayoutElement[]) => void;
  recomputeStyleName: (textFrames: readonly LayoutTextFrameElement[]) => void;
  recomputeAllStyles: () => void;
};

/**
 * EditManager의 `layoutSelectionChange` 이벤트를 구독하여 선택된 요소에서
 * 파생되는 스타일 상태(text/textFrame/column/frame/image)를 관리하는 훅.
 *
 * - 단락 선택 → text/textFrame/column 스타일 갱신
 * - 프레임 선택 → frame/image 스타일 갱신
 * - 선택 해제 → 모든 스타일 undefined
 *
 * @param options - {@link UseEditorSelectionStyleOptions}
 * @returns 선택 파생 스타일 상태와 갱신 함수
 *
 * @example
 * ```tsx
 * const sel = useEditorSelectionStyle({ editManagerRef });
 * // EditorRibbon에 sel.selectionFrameStyle, sel.selectionTextStyle 등 전달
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
  const [selectionStyleName, setSelectionStyleName] = React.useState<string | null | undefined>(undefined);
  const [selectionStyleNameMixed, setSelectionStyleNameMixed] = React.useState<boolean>(false);
  const [selectionStyleNameOverride, setSelectionStyleNameOverride] = React.useState<boolean>(false);
  const [selectionCharacterStyleName, setSelectionCharacterStyleName] = React.useState<string | null | undefined>(undefined);
  const [selectionCharacterStyleNameMixed, setSelectionCharacterStyleNameMixed] = React.useState<boolean>(false);
  const [selectionCharacterStyleNameOverride, setSelectionCharacterStyleNameOverride] = React.useState<boolean>(false);
  const [hasTextSelection, setHasTextSelection] = React.useState<boolean>(false);
  const [noteFocused, setNoteFocused] = React.useState<boolean>(false);
  /**
   * Selection-derived column setting for the selected textFrames.
   * `undefined` when no textFrame is selected (popover disabled).
   * When multiple textFrames with differing column/gap are selected,
   * conflicting fields resolve to a single representative (first textFrame)
   * — the popover still edits all of them together.
   */
  const [selectionColumnSetting, setSelectionColumnSetting] = React.useState<ColumnSetting | undefined>(undefined);
  /**
   * Editable inner width (mm) of the frame that contains the first selected
   * textFrame. Drives the column-setting popover's width math.
   */
  const [selectionEditableWidth, setSelectionEditableWidth] = React.useState<number | undefined>(undefined);

  /**
   * Selection-derived frame style for the selected frames.
   * `undefined` when no frame is selected (popover disabled).
   * When multiple frames with differing values are selected,
   * conflicting fields resolve to `undefined` (mixed display).
   */
  const [selectionFrameStyle, setSelectionFrameStyle] = React.useState<PartialFrameStyle | undefined>(undefined);

  const [selectionImageStyle, setSelectionImageStyle] = React.useState<PartialImageStyle | undefined>(undefined);

  const [selectionTdStyle, setSelectionTdStyle] = React.useState<PartialTdStyle | undefined>(undefined);
  const [selectedTds, setSelectedTds] = React.useState<readonly LayoutTableCellElement[]>([]);

  const recomputeSelectionFrameStyle = React.useCallback(
    (layouts: readonly LayoutElement[]): void => {
      setSelectionFrameStyle(computeSelectionFrameStyle(layouts));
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

  const recomputeStyleName = React.useCallback(
    (textFrames: readonly LayoutTextFrameElement[]): void => {
      const { styleName, mixed } = recomputeSelectionStyleName(textFrames as LayoutTextFrameElement[]);
      setSelectionStyleName(styleName);
      setSelectionStyleNameMixed(mixed);
      const hasOverride = styleName !== undefined && styleName !== null && textFrames.some((tf) => {
        if (tf.model) {
          return tf.model.getCommonBlockStyleNameInRange(0, tf.model.plainText.length).hasOverride;
        }
        return Object.keys(tf.textStyle ?? {}).length > 0 || Object.keys(tf.paragraphStyle ?? {}).length > 0;
      });
      setSelectionStyleNameOverride(hasOverride);
    },
    [],
  );

  const recomputeAllStyles = React.useCallback((): void => {
    const manager = editManagerRef.current;
    const focused = manager?.focusedTextFrame;
    const focusedNote = manager?.focusedNote ?? null;
    if ((focused || focusedNote !== null) && manager?.currentStyle) {
      const cur = manager.currentStyle;
      setSelectionTextStyle(cur.textStyle);
      setSelectionParagraphStyle(cur.paragraphStyle);
      if ('paragraphStyleName' in cur) {
        setSelectionStyleName(cur.paragraphStyleName);
        setSelectionStyleNameMixed(cur.paragraphStyleNameMixed ?? false);
        setSelectionStyleNameOverride(cur.paragraphStyleNameOverride ?? false);
      }
      if ('characterStyleName' in cur) {
        setSelectionCharacterStyleName(cur.characterStyleName);
        setSelectionCharacterStyleNameMixed(cur.characterStyleNameMixed ?? false);
        setSelectionCharacterStyleNameOverride(cur.characterStyleNameOverride ?? false);
      }
      if (focusedNote !== null) {
        setHasTextSelection(hasActiveNoteSelection(focusedNote.selection));
      } else {
        const norm = manager.selection?.normalized();
        setHasTextSelection(norm !== undefined && norm.start.textOffset < norm.end.textOffset);
      }
      return;
    }
    const textFrames = resolveTextFramesFromLayouts(selectedLayoutsRef.current);
    recomputeStyleName(textFrames);
    setSelectionTextStyle(recomputeSelectionTextStyle(textFrames));
    setSelectionParagraphStyle(recomputeSelectionParagraphStyle(textFrames));
  }, [editManagerRef, recomputeStyleName, setSelectionTextStyle, setSelectionParagraphStyle]);

  React.useEffect(() => {
    selectedLayoutsRef.current = selectedLayouts;
  }, [selectedLayouts]);

  React.useEffect(() => {
    if (!editManagerRef.current) return;
    const manager = editManagerRef.current;
    const handleLayoutSelectionChange = (event: EditManagerEvent): void => {
      const layouts = event.selectedLayouts ?? [];
      // ref를 동기적으로 갱신한다 — useEffect 동기화는 한 렌더 뒤처지므로,
      // 선택 해제 직후 같은 틱에 발화하는 focusChange가 stale ref를 읽어
      // 이미 undefined로 해제된 스타일을 다시 채우는 버그를 막는다.
      selectedLayoutsRef.current = layouts;
      setSelectedLayouts(layouts);

      const textFrameLayouts = resolveTextFramesFromLayouts(layouts);
      if (textFrameLayouts.length < 1) {
        setSelectionTextStyle(undefined);
        setSelectionParagraphStyle(undefined);
        setSelectionStyleName(undefined);
        setSelectionStyleNameMixed(false);
        setSelectionStyleNameOverride(false);
        setSelectionCharacterStyleName(undefined);
        setSelectionCharacterStyleNameMixed(false);
        setSelectionCharacterStyleNameOverride(false);
        setHasTextSelection(false);
        setSelectionColumnSetting(undefined);
        setSelectionEditableWidth(undefined);
      } else {
        const nextTextStyle = recomputeSelectionTextStyle(textFrameLayouts);
        const nextParagraphStyle = recomputeSelectionParagraphStyle(textFrameLayouts);
        const { setting: nextColumnSetting, editableWidth: nextEditableWidth } =
          recomputeSelectionColumnSetting(textFrameLayouts);

        setSelectionTextStyle(nextTextStyle);
        setSelectionParagraphStyle(nextParagraphStyle);
        recomputeStyleName(textFrameLayouts);
        setSelectionCharacterStyleName(undefined);
        setSelectionCharacterStyleNameMixed(false);
        setSelectionCharacterStyleNameOverride(false);
        setHasTextSelection(false);
        setSelectionColumnSetting(nextColumnSetting);
        setSelectionEditableWidth(nextEditableWidth);
      }

      if (layouts.length < 1) {
        setSelectionFrameStyle(undefined);
        setSelectionImageStyle(undefined);
        setSelectedTds([]);
        setSelectionTdStyle(undefined);
      } else {
        recomputeSelectionFrameStyle(layouts);
        recomputeSelectionImageStyle(layouts);
        recomputeSelectionTdStyle(layouts);
      }
    };
    manager.addEventListener('layoutSelectionChange', handleLayoutSelectionChange);
    return () => {
      manager.removeEventListener('layoutSelectionChange', handleLayoutSelectionChange);
    };
  }, [editManagerRef, recomputeSelectionFrameStyle, recomputeSelectionImageStyle, recomputeSelectionTdStyle, recomputeStyleName]);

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
    const syncFromCurrentStyle = (style: NonNullable<EditManagerEvent['style']>): void => {
      setSelectionTextStyle((prev) =>
        shallowEqualStyle(prev, style.textStyle) ? prev : style.textStyle,
      );
      setSelectionParagraphStyle((prev) =>
        shallowEqualStyle(prev, style.paragraphStyle) ? prev : style.paragraphStyle,
      );
      if ('paragraphStyleName' in style) {
        setSelectionStyleName(style.paragraphStyleName);
        setSelectionStyleNameMixed(style.paragraphStyleNameMixed ?? false);
        setSelectionStyleNameOverride(style.paragraphStyleNameOverride ?? false);
      }
      if ('characterStyleName' in style) {
        setSelectionCharacterStyleName(style.characterStyleName);
        setSelectionCharacterStyleNameMixed(style.characterStyleNameMixed ?? false);
        setSelectionCharacterStyleNameOverride(style.characterStyleNameOverride ?? false);
      }
      const noteSel = manager.focusedNote?.selection;
      const bodyNorm = noteSel === undefined || noteSel === null ? manager.selection?.normalized() : undefined;
      const hasSelection = noteSel !== null && noteSel !== undefined
        ? hasActiveNoteSelection(noteSel)
        : bodyNorm !== undefined && bodyNorm.start.textOffset < bodyNorm.end.textOffset;
      setHasTextSelection(hasSelection);
    };

    const handleStyleChange = (event: EditManagerEvent): void => {
      if (event.pendingStyle !== undefined) {
        setSelectionTextStyle((prev) =>
          shallowEqualStyle(prev, event.pendingStyle as Partial<TextStyle>) ? prev : event.pendingStyle as Partial<TextStyle>,
        );
        const cur = manager.currentStyle;
        if (cur) {
          setSelectionParagraphStyle((prev) =>
            shallowEqualStyle(prev, cur.paragraphStyle) ? prev : cur.paragraphStyle,
          );
        }
        return;
      }
      if (manager.pendingNextStyle !== undefined) return;
      const style = event.style;
      if (!style) return;
      syncFromCurrentStyle(style);
    };

    const handleCursorMove = (): void => {
      if (!manager.focusedController && manager.focusedNote === null) return;
      const noteSel = manager.focusedNote?.selection;
      const norm = noteSel === undefined || noteSel === null ? manager.selection?.normalized() : undefined;
      const hasSelection = noteSel !== null && noteSel !== undefined
        ? hasActiveNoteSelection(noteSel)
        : norm !== undefined && norm.start.textOffset < norm.end.textOffset;
      setHasTextSelection(hasSelection);
      const cur = manager.currentStyle;
      if (cur && manager.pendingNextStyle === undefined) {
        syncFromCurrentStyle(cur);
      }
    };

    const handleFocusChange = (): void => {
      const focused = manager.focusedTextFrame;
      if (focused) {
        setNoteFocused(false);
        const cur = manager.currentStyle;
        if (cur) syncFromCurrentStyle(cur);
        else recomputeStyleName([focused]);
        return;
      }
      if (manager.focusedNote !== null) {
        // note 편집 포커스 — 노트 커서 표면 스타일을 툴바에 채택한다
        setNoteFocused(true);
        const cur = manager.currentStyle;
        if (cur) syncFromCurrentStyle(cur);
        return;
      }
      setNoteFocused(false);
      setSelectionCharacterStyleName(undefined);
      setSelectionCharacterStyleNameMixed(false);
      setSelectionCharacterStyleNameOverride(false);
      setHasTextSelection(false);
      const textFrameLayouts = resolveTextFramesFromLayouts(selectedLayoutsRef.current);
      if (textFrameLayouts.length < 1) {
        setSelectionTextStyle(undefined);
        setSelectionParagraphStyle(undefined);
        setSelectionStyleName(undefined);
        setSelectionStyleNameMixed(false);
        setSelectionStyleNameOverride(false);
      } else {
        setSelectionTextStyle(recomputeSelectionTextStyle(textFrameLayouts));
        setSelectionParagraphStyle(recomputeSelectionParagraphStyle(textFrameLayouts));
        recomputeStyleName(textFrameLayouts);
      }
    };

    const handleNoteFocusChange = (event: EditManagerEvent): void => {
      const noteId = event.noteFocusDetail?.footnoteId;
      setNoteFocused(noteId !== null && noteId !== undefined);
      if (noteId === null || noteId === undefined) {
        // note 편집 종료 — 본문 포커스 없음 경로와 동일 정리
        handleFocusChange();
        return;
      }
      const cur = manager.currentStyle;
      if (cur) syncFromCurrentStyle(cur);
    };

    manager.addEventListener('styleChange', handleStyleChange);
    manager.addEventListener('cursorMove', handleCursorMove);
    manager.addEventListener('focusChange', handleFocusChange);
    manager.addEventListener('noteFocusChange', handleNoteFocusChange);
    return () => {
      manager.removeEventListener('styleChange', handleStyleChange);
      manager.removeEventListener('cursorMove', handleCursorMove);
      manager.removeEventListener('focusChange', handleFocusChange);
      manager.removeEventListener('noteFocusChange', handleNoteFocusChange);
    };
  }, [editManagerRef, recomputeStyleName]);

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

  /**
   * applyStyleName이 발화하는 framePropertyChange { property: 'styleName' }를
   * 구독해 선택된 단락들의 참조 표시를 즉시 재계산한다 — 콤보 표시가
   * 값 복사가 아닌 실제 참조를 따라가게 한다 (T2).
   */
  React.useEffect(() => {
    if (!editManagerRef.current) return;
    const manager = editManagerRef.current;
    const handleFramePropertyChange = (event: EditManagerEvent): void => {
      if (event.framePropertyDetail?.property !== 'styleName') return;
      const focused = manager.focusedTextFrame;
      if (focused && manager.currentStyle) {
        const cur = manager.currentStyle;
        setSelectionTextStyle(cur.textStyle);
        setSelectionParagraphStyle(cur.paragraphStyle);
        if ('paragraphStyleName' in cur) {
          setSelectionStyleName(cur.paragraphStyleName);
          setSelectionStyleNameMixed(cur.paragraphStyleNameMixed ?? false);
          setSelectionStyleNameOverride(cur.paragraphStyleNameOverride ?? false);
        }
        return;
      }
      const textFrameLayouts = resolveTextFramesFromLayouts(selectedLayoutsRef.current);
      recomputeStyleName(textFrameLayouts);
      // 참조 변경은 유효 스타일도 바꾼다 — 속성 입력란(글꼴·크기·행간)을 즉시 갱신 (§6.2).
      setSelectionTextStyle(recomputeSelectionTextStyle(textFrameLayouts));
      setSelectionParagraphStyle(recomputeSelectionParagraphStyle(textFrameLayouts));
    };
    manager.addEventListener('framePropertyChange', handleFramePropertyChange);
    return () => manager.removeEventListener('framePropertyChange', handleFramePropertyChange);
  }, [editManagerRef, recomputeStyleName]);

  return {
    selectedLayouts,
    setSelectedLayouts,
    selectedLayoutsRef,
    selectionTextStyle,
    selectionParagraphStyle,
    selectionStyleName,
    selectionStyleNameMixed,
    selectionStyleNameOverride,
    selectionCharacterStyleName,
    selectionCharacterStyleNameMixed,
    selectionCharacterStyleNameOverride,
    hasTextSelection,
    noteFocused,
    selectionColumnSetting,
    selectionEditableWidth,
    selectionFrameStyle,
    selectionImageStyle,
    selectionTdStyle,
    selectedTds,
    setSelectionFrameStyle,
    setSelectionImageStyle,
    setSelectionTdStyle,
    setSelectionTextStyle,
    setSelectionParagraphStyle,
    setSelectionColumnSetting,
    setSelectionEditableWidth,
    recomputeSelectionFrameStyle,
    recomputeSelectionImageStyle,
    recomputeSelectionTdStyle,
    recomputeStyleName,
    recomputeAllStyles,
  };
};