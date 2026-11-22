import * as React from 'react';
import {
  LayoutFrameElement,
  TEXT_INLINE_STYLE_FIELDS,
  type EditManager,
  type LayoutElement,
  type TextStyle,
  type ParagraphStyle,
  type TextInlineStyle,
} from 'layout-element/react';
import {
  resolveTextFramesFromLayouts,
  recomputeSelectionTextStyle,
  recomputeSelectionParagraphStyle,
  recomputeSelectionColumnSetting,
  applyPopoverColumnSetting,
  applyPopoverFrameStyle,
  applyPopoverImageStyle,
  applyPopoverTdStyle,
  computeSelectionTdStyle,
  resolveTdsFromLayouts,
  beginMutationBatch,
  endMutationBatch,
  type ColumnSetting,
} from '../components/index';
import type { ZIndexOrder } from 'layout-element';
import type { PartialFrameStyle, PartialImageStyle, PartialTdStyle } from '../components/dialog';
import type { LayoutTableCellElement } from 'layout-element';

/**
 * patch를 인라인 필드만 추려 pending 스타일로 병합한다.
 *
 * pending은 "이후 입력에 적용될 **전체** 인라인 스타일"이다 — 최초 설정 시
 * 현재 커서 위치의 삽입점 유효 스타일(인라인 포함)로 시드하고, 이후 사용자가
 * 설정하는 값이 해당 필드를 덮어쓴다. 그래야 새 텍스트가 주변과 동일한
 * 글꼴/크기를 유지하면서 새로 설정한 필드만 달라진다(워드프로세서 관례).
 *
 * undefined 값은 pending에서 해당 키를 제거한다 (툴바 토글 해제 반영).
 * 문단 전용 필드(indent 포함 — ParagraphStyle 소속)는 pending에 담지 않는다 —
 * pending은 "이후 입력에 적용할 인라인 값"이므로 문단 필드는 즉시 적용 경로를 따른다.
 *
 * @param base - 현재 pending 스타일 또는 최초 시드용 기저 스타일
 * @param patch - 적용할 TextStyle 부분 객체
 * @returns 병합된 pending 스타일 (빈 객체 가능 — 모든 필드가 제거된 경우)
 */
const applyPendingPatch = (
  base: Partial<TextInlineStyle> | undefined,
  patch: Partial<TextStyle>,
): Partial<TextInlineStyle> => {
  const merged: Record<string, unknown> = { ...base };
  for (const field of TEXT_INLINE_STYLE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(patch, field)) continue;
    const value = patch[field as keyof TextStyle];
    if (value === undefined) {
      delete merged[field];
    } else {
      merged[field] = value;
    }
  }
  return merged as Partial<TextInlineStyle>;
};

type UseEditorDialogHandlersOptions = {
  /** 현재 선택된 레이아웃 요소 배열. */
  selectedLayouts: readonly LayoutElement[];
  /** EditManager ref — 텍스트/문단 스타일 주입(`applyTextStyle`) 위임용. */
  editManagerRef: React.RefObject<EditManager | null>;
  /** LayoutDocumentElement.data 동기화 콜백. */
  syncPageDataFromElement: () => void;
  /** undo/redo 히스토리에 스냅샷을 push하는 콜백. */
  pushSnapshot: () => void;
  /** selectionFrameStyle 갱신 콜백 (z-index/role/priority 변경 후 동기화). */
  recomputeSelectionFrameStyle: (layouts: readonly LayoutElement[]) => void;
  /** selectionImageStyle 갱신 콜백. */
  recomputeSelectionImageStyle: (layouts: readonly LayoutElement[]) => void;
  /** selectionTextStyle 갱신 setter. */
  setSelectionTextStyle: (value: Partial<TextStyle> | undefined) => void;
  /** selectionParagraphStyle 갱신 setter. */
  setSelectionParagraphStyle: (value: Partial<ParagraphStyle> | undefined) => void;
  /** 명명 스타일 참조/오버라이드("+") 재계산 콜백 — 오버라이드 변경 직후 호출. */
  recomputeStyleName: (textFrames: readonly import('layout-element').LayoutTextFrameElement[]) => void;
  /** selectionColumnSetting 갱신 setter. */
  setSelectionColumnSetting: (value: ColumnSetting | undefined) => void;
  /** selectionEditableWidth 갱신 setter. */
  setSelectionEditableWidth: (value: number | undefined) => void;
  /** 선택된 TD 배열. */
  selectedTds: readonly LayoutTableCellElement[];
  /** selectionTdStyle 갱신 setter. */
  setSelectionTdStyle: (value: PartialTdStyle | undefined) => void;
};

export type UseEditorDialogHandlersResult = {
  /** Popover/다이얼로그에서 텍스트 스타일 변경 시 호출 (즉시 적용). */
  handlePopoverTextStyleChange: (partial: Partial<TextStyle>) => void;
  /** 상단 툴바에서 텍스트 스타일 변경 시 호출 (커서 상태면 pending style로 보관). */
  handleToolbarTextStyleChange: (partial: Partial<TextStyle>) => void;
  /** 상단 툴바에서 명명 스타일 참조 변경 시 호출 (값 복사 금지 — applyStyleName 위임). */
  handleStyleNameChange: (name: string | null) => void;
  /** Popover에서 단락 스타일 변경 시 호출. */
  handlePopoverParagraphStyleChange: (partial: Partial<ParagraphStyle>) => void;
  /** Popover에서 단 설정 변경 시 호출. */
  handlePopoverColumnSettingChange: (setting: ColumnSetting) => void;
  /** Popover에서 프레임 스타일 변경 시 호출. */
  handlePopoverFrameStyleChange: (partial: PartialFrameStyle) => void;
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
 * - 텍스트/단락/단/프레임/이미지 스타일 변경 적용
 * - z-index 순서 변경 (형제 프레임 기준)
 * - 적용 후 selection 파생 상태를 재계산하여 Popover UI에 반영
 *
 * @param options - {@link UseEditorDialogHandlersOptions}
 * @returns popover/툴바 change 핸들러 모음
 *
 * @example
 * ```tsx
 * const handlers = useEditorDialogHandlers({
 *   selectedLayouts,
 *   syncPageDataFromElement,
 *   pushSnapshot,
 *   recomputeSelectionFrameStyle,
 *   recomputeSelectionImageStyle,
 *   setSelectionTextStyle,
 *   setSelectionParagraphStyle,
 *   setSelectionColumnSetting,
 *   setSelectionEditableWidth,
 *   selectedTds,
 *   setSelectionTdStyle,
 * });
 * // <EditorRibbon onTextStyleChange={handlers.handlePopoverTextStyleChange} />
 * ```
 */
export const useEditorDialogHandlers = ({
  selectedLayouts,
  editManagerRef,
  syncPageDataFromElement,
  pushSnapshot,
  recomputeSelectionFrameStyle,
  recomputeSelectionImageStyle,
  setSelectionTextStyle,
  setSelectionParagraphStyle,
  recomputeStyleName,
  setSelectionColumnSetting,
  setSelectionEditableWidth,
  selectedTds,
  setSelectionTdStyle,
}: UseEditorDialogHandlersOptions): UseEditorDialogHandlersResult => {
  /**
   * Popover/툴바/다이얼로그 공통 텍스트 스타일 즉시 적용.
   *
   * 주입 후 툴바 동기화 소스는 편집 포커스 여부로 결정한다:
   * - 포커스 O → `EditManager.currentStyle` (커서/selection 위치 기반 유효 스타일.
   *   인라인 런에 주입된 스타일이 그대로 툴바에 표시된다)
   * - 포커스 X → 문단 요소 기반 재계산 (레이아웃 선택 상태의 기존 경로 유지)
   *
   * @param partial - 적용할 TextStyle 부분 객체
   * @returns 반환값 없음 — 주입 결과는 selectionTextStyle 갱신으로 반영됨
   * @throws 발생시키지 않음 — EditManager 미연결 또는 빈 patch는 조기 반환
   */
   const handlePopoverTextStyleChange = React.useCallback(
     (partial: Partial<TextStyle>): void => {
       const manager = editManagerRef.current;
       if (!manager) return;
       // pickDefined를 사용하지 않는다 — undefined 값은 '오버라이드 제거'를 의미하므로
       // _applyTextFrameLevelStyle이 hasOwnProperty로 명시적 전달을 감지한다.
       // pickDefined가 undefined 값을 제거하면 italic/underline/breakline/outline의
       // 토글 해제가 동작하지 않는다.
        if (Object.keys(partial as Record<string, unknown>).length < 1) return;
        manager.applyTextStyle(partial);
      syncPageDataFromElement();
      pushSnapshot();
      const focusedStyle = manager.currentStyle;
      setSelectionTextStyle(
        focusedStyle !== null
          ? focusedStyle.textStyle
          : recomputeSelectionTextStyle(resolveTextFramesFromLayouts(selectedLayouts)),
      );
      // 오버라이드가 추가/제거되면 "+"(selectionStyleNameOverride)도 즉시 갱신한다.
      // 포커스 편집 모드(focusedTextFrame !== null)에서는 selectedLayouts가 비어
      // 있으므로 포커스 프레임을 우선 참조한다 — 빈 배열로 재계산하면 콤보 표시가
      // undefined로 초기화된다 (§2 경계 조건).
      const styleTargets =
        manager.focusedTextFrame !== null
          ? [manager.focusedTextFrame]
          : resolveTextFramesFromLayouts(selectedLayouts);
      recomputeStyleName(styleTargets);
    },
    [editManagerRef, selectedLayouts, syncPageDataFromElement, pushSnapshot, setSelectionTextStyle, recomputeStyleName],
  );

  /**
   * 상단 툴바에서 텍스트 스타일 변경 시 호출된다 (pending style 지원).
   *
   * 포커스 + selection 없음(커서 상태)이면 즉시 적용 대신 **pending style**로
   * 보관한다 — 기존 런/문단은 변경되지 않고, 이후 타이핑/붙여넣기/IME 확정
   * 텍스트에만 적용된다. 커서 이동·selection 형성 시 서브모듈이 pending을 해제한다.
   * selection 있음/포커스 없음은 기존 즉시 적용 경로로 위임한다.
   * TextStyleDialog(즉시 적용 유지)는 `handlePopoverTextStyleChange`를 사용한다.
   *
   * @param partial - 적용할 TextStyle 부분 객체
   * @returns 반환값 없음 — pending 설정 결과는 selectionTextStyle 갱신으로 반영됨
   * @throws 발생시키지 않음 — EditManager 미연결 또는 빈 patch는 조기 반환
   */
  const handleToolbarTextStyleChange = React.useCallback(
    (partial: Partial<TextStyle>): void => {
      const manager = editManagerRef.current;
      if (!manager) return;
      if (Object.keys(partial as Record<string, unknown>).length < 1) return;

      // pending 모드: 포커스 + selection 없음(커서 상태) → 이후 입력에 적용
      const pendingEligible = manager.focusedTextFrame !== null
        && manager.selection === null;
      if (pendingEligible) {
        // 최초 설정(undefined 상태)이면 현재 커서 위치의 삽입점 유효 스타일로
        // 시드한다 — pending은 "이후 입력의 전체 인라인 스타일"이므로, 새로
        // 설정하는 값이 아닌 필드는 현재 위치의 유효 스타일을 유지해야
        // 타이핑 연속성이 보존된다.
        const base = manager.pendingNextStyle ?? manager.pendingBaseStyle;
        const next = applyPendingPatch(base, partial);
        manager.setPendingNextStyle(Object.keys(next).length > 0 ? next : undefined);
        // 툴바 표시를 pending 값으로 전환한다 — 커서 위치 유효 스타일과 무관.
        setSelectionTextStyle(next as Partial<TextStyle>);
        return;
      }

      handlePopoverTextStyleChange(partial);
    },
    [editManagerRef, handlePopoverTextStyleChange, setSelectionTextStyle],
  );

  /**
   * 상단 툴바에서 명명 스타일 참조를 변경한다.
   *
   * 값 복사가 아니라 `EditManager.applyStyleName`(참조 기록/소거)을 위임한다.
   * 참조 변경은 프레임 속성이므로 런 맵·커서 상태와 무관하다 (T2).
   *
   * @param name - 스타일 이름. `null`이면 [스타일없음](참조 소거).
   * @returns 반환값 없음 — 적용 결과는 framePropertyChange 구독으로 반영됨
   * @throws 발생시키지 않음 — EditManager 미연결이면 조기 반환
   */
  const handleStyleNameChange = React.useCallback(
    (name: string | null): void => {
      const manager = editManagerRef.current;
      if (!manager) return;
      manager.applyStyleName(name);
      syncPageDataFromElement();
      pushSnapshot();
    },
    [editManagerRef, syncPageDataFromElement, pushSnapshot],
  );

  /**
   * Popover/툴바에서 단락 스타일 변경 시 호출된다.
   *
   * 툴바 동기화 소스는 텍스트 스타일 핸들러와 동일하게 포커스 여부로 결정한다:
   * 포커스 O → `EditManager.currentStyle.paragraphStyle`(유효 단락 스타일),
   * 포커스 X → 문단 요소 기반 재계산.
   *
   * @param partial - 적용할 ParagraphStyle 부분 객체
   * @returns 반환값 없음 — 주입 결과는 selectionParagraphStyle 갱신으로 반영됨
   * @throws 발생시키지 않음 — EditManager 미연결 또는 빈 patch는 조기 반환
   */
   const handlePopoverParagraphStyleChange = React.useCallback(
     (partial: Partial<ParagraphStyle>): void => {
       const manager = editManagerRef.current;
       if (!manager) return;
       // pickDefined 사용 금지 — 이유는 handlePopoverTextStyleChange와 동일
       if (Object.keys(partial as Record<string, unknown>).length < 1) return;
        manager.applyTextStyle({}, partial);
      syncPageDataFromElement();
      pushSnapshot();
      const focusedStyle = manager.currentStyle;
      setSelectionParagraphStyle(
        focusedStyle !== null
          ? focusedStyle.paragraphStyle
          : recomputeSelectionParagraphStyle(resolveTextFramesFromLayouts(selectedLayouts)),
      );
      // 문단 오버라이드(lineGap/textAlign 등)가 추가/제거되면 "+"도 즉시 갱신한다.
      // 포커스 편집 모드에서는 selectedLayouts가 비므로 포커스 프레임을 우선 참조한다.
      const styleTargets =
        manager.focusedTextFrame !== null
          ? [manager.focusedTextFrame]
          : resolveTextFramesFromLayouts(selectedLayouts);
      recomputeStyleName(styleTargets);
    },
    [editManagerRef, selectedLayouts, syncPageDataFromElement, pushSnapshot, setSelectionParagraphStyle, recomputeStyleName],
  );

  const handlePopoverColumnSettingChange = React.useCallback(
    (setting: ColumnSetting): void => {
      const textFrameLayouts = resolveTextFramesFromLayouts(selectedLayouts);
      if (textFrameLayouts.length < 1) return;
      applyPopoverColumnSetting(textFrameLayouts, setting);
      syncPageDataFromElement();
      pushSnapshot();
      const next = recomputeSelectionColumnSetting(textFrameLayouts);
      setSelectionColumnSetting(next.setting);
      setSelectionEditableWidth(next.editableWidth);
    },
    [selectedLayouts, syncPageDataFromElement, pushSnapshot, setSelectionColumnSetting, setSelectionEditableWidth],
  );

  const handlePopoverFrameStyleChange = React.useCallback(
    (partial: PartialFrameStyle): void => {
      if (selectedLayouts.length < 1) return;
      const manager = editManagerRef.current;
      const lockup = manager?.getLockupState();
      if (partial.position !== undefined && lockup && manager?.convertLockupPosition(lockup.uid, partial.position)) {
        const rest = { ...partial };
        delete rest.position;
        if (Object.keys(rest).length > 0) {
          beginMutationBatch();
          try {
            applyPopoverFrameStyle(selectedLayouts, rest);
          } finally {
            endMutationBatch();
          }
        }
        // lockupChange 리스너가 스냅샷을 push한다 — 이중 push 금지.
        syncPageDataFromElement();
        recomputeSelectionFrameStyle(selectedLayouts);
        return;
      }

      const { crossPageCount, crossPageDestWidth, crossPageDestWidthMm, ...frameFields } = partial;
      const touchesCrossPage = crossPageCount !== undefined
        || crossPageDestWidth !== undefined
        || crossPageDestWidthMm !== undefined;

      if (Object.keys(frameFields).length > 0) {
        beginMutationBatch();
        try {
          applyPopoverFrameStyle(selectedLayouts, frameFields);
        } finally {
          endMutationBatch();
        }
      }

      if (touchesCrossPage && manager) {
        const frameIds = selectedLayouts
          .filter((layout): layout is LayoutFrameElement => layout instanceof LayoutFrameElement && !!layout.id)
          .map(layout => layout.id!);
        // 명시적 zIndex 입력은 사용자 값 우선 — 걸침 자동 배치로 덮지 않는다.
        const placement = partial.zIndex === undefined ? 'front' : 'preserve';
        const committed = manager.applyCrossPageSpan(
          frameIds,
          { crossPageCount, crossPageDestWidth, crossPageDestWidthMm },
          { placement, positionChanged: partial.position !== undefined },
        );
        if (committed) return;
      }

      syncPageDataFromElement();
      pushSnapshot();
      recomputeSelectionFrameStyle(selectedLayouts);
    },
    [editManagerRef, selectedLayouts, syncPageDataFromElement, pushSnapshot, recomputeSelectionFrameStyle],
  );

  const handleZIndexOrderChange = React.useCallback(
    (order: ZIndexOrder): void => {
      editManagerRef.current?.reorderSelectedLayouts(order);
    },
    [editManagerRef],
  );

  const handlePopoverImageStyleChange = React.useCallback(
    (partial: PartialImageStyle): void => {
      if (selectedLayouts.length < 1) return;
      applyPopoverImageStyle(selectedLayouts, partial);
      syncPageDataFromElement();
      pushSnapshot();
      recomputeSelectionImageStyle(selectedLayouts);
    },
    [selectedLayouts, syncPageDataFromElement, pushSnapshot, recomputeSelectionImageStyle],
  );

  const handlePopoverTdStyleChange = React.useCallback(
    (partial: PartialTdStyle): void => {
      if (selectedTds.length < 1) return;
      applyPopoverTdStyle(selectedTds, partial);
      syncPageDataFromElement();
      pushSnapshot();
      setSelectionTdStyle(computeSelectionTdStyle(resolveTdsFromLayouts(selectedLayouts)));
    },
    [selectedTds, selectedLayouts, syncPageDataFromElement, pushSnapshot, setSelectionTdStyle],
  );

  return {
    handlePopoverTextStyleChange,
    handleToolbarTextStyleChange,
    handleStyleNameChange,
    handlePopoverParagraphStyleChange,
    handlePopoverColumnSettingChange,
    handlePopoverFrameStyleChange,
    handleZIndexOrderChange,
    handlePopoverImageStyleChange,
    handlePopoverTdStyleChange,
  };
};