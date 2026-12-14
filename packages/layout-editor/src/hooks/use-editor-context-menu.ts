import * as React from 'react';
import {
  LayoutFrameElement,
  type FramePosition,
  type FrameRole,
  type FrameData,
  type DocumentData,
  type LayoutElement,
  type TextStyle,
  type ParagraphStyle,
  type EditManager,
  type EditManagerEvent,
} from 'layout-element/react';
import { LayoutTableCellElement, LayoutTableElement, type TableKeyboardController } from 'layout-element';
import {
  resolveTextFrameFromLayout,
  resolveTextFramesFromLayouts,
  NONE_ROLE_OPTION,
  recomputeSelectionTextStyle,
  recomputeSelectionParagraphStyle,
  recomputeSelectionStyleName,
  recomputeSelectionColumnSetting,
  computeSelectionFrameStyle,
  computeFrameDimensions,
  computeSelectionImageStyle,
  computeSelectionTdStyle,
  resolveTdsFromLayouts,
  buildSelectionKey,
  mergeTextStyle,
  mergeParagraphStyle,
  BOX_POSITION_OPTIONS,
  type ContextMenuItemDescriptor,
  type ColumnSetting,
  type FrameDimensions,
  type LayoutEditorRole,
  type PartialFrameStyle,
} from '../components/index';
import { buildRoleMenuItems, getBaseRoleOptions } from './build-role-menu-items';
import { deriveLockupActionState } from '../lib/lockup-actions';
import { useEditorFeatures } from '../components/features/features-context';
import { ALIGN_REFERENCE_OPTIONS, isAlignReferenceDisabled, isDistributeActionDisabled } from '../components/ribbon/shared';
import type { UseAlignActionsResult } from './use-align-actions';
import type { PartialImageStyle, PartialTdStyle } from '../components/dialog';
import { normalizePatternFrameData } from '../lib/pattern-data';
import type { ZIndexOrder } from 'layout-element';

type EditorContextMenuTarget = LayoutFrameElement | null;

/**
 * 우클릭 시점에 캡처한 다이얼로그 초기값 스냅샷.
 *
 * 다이얼로그(Text/Column/Frame/Image/Td)에 전달하는 prop은 툴바의 상시 동기화
 * 값(`selectionTextStyle` 등)과 무관하게, 우클릭 이벤트 발생 시점의 선택
 * 대상에서 추출한 값이다. 메뉴를 연 뒤 캔버스가 변해도 다이얼로그 초기값은
 * 우클릭 시점 기준으로 유지된다.
 */
type ContextMenuDialogSnapshot = {
  textStyle: Partial<TextStyle> | undefined;
  paragraphStyle: Partial<ParagraphStyle> | undefined;
  styleName: string | null | undefined;
  styleNameMixed: boolean;
  styleNameOverride: boolean;
  characterStyleName: string | null | undefined;
  characterStyleNameMixed: boolean;
  characterStyleNameOverride: boolean;
  characterStyleDisabled: boolean;
  columnSetting: ColumnSetting | undefined;
  editableWidth: number | undefined;
  frameStyle: PartialFrameStyle | undefined;
  frameDimensions: FrameDimensions;
  imageStyle: PartialImageStyle | undefined;
  tdStyle: PartialTdStyle | undefined;
  selectedTds: readonly LayoutTableCellElement[];
  /** 우클릭 시점 선택 대상 key. 다이얼로그 로컬 상태 동기화 트리거로 사용. */
  selectionKey: string;
  /** 우클릭 시점 단락 contentType 프레임 개수. 1이면 "선택안함" 옵션을 숨긴다. */
  textFrameFrameCount: number;
  /** 우클릭 시점 선택된 프레임 개수 (FrameStyleDialog "선택안함" 옵션 판정). */
  frameCount: number;
  /** 우클릭 시점 이미지 contentType 프레임 개수 (ImageStyleDialog 옵션 판정). */
  imageFrameCount: number;
  /** 우클릭 시점 대상 프레임의 content 타입 (FrameStyleDialog 표시 전환). */
  frameContentType: 'image' | 'text-frame' | 'table' | null;
};

const EMPTY_SNAPSHOT: ContextMenuDialogSnapshot = {
  textStyle: undefined,
  paragraphStyle: undefined,
  styleName: undefined,
  styleNameMixed: false,
  styleNameOverride: false,
  characterStyleName: undefined,
  characterStyleNameMixed: false,
  characterStyleNameOverride: false,
  characterStyleDisabled: true,
  columnSetting: undefined,
  editableWidth: undefined,
  frameStyle: undefined,
  frameDimensions: undefined,
  imageStyle: undefined,
  tdStyle: undefined,
  selectedTds: [],
  selectionKey: '',
  textFrameFrameCount: 0,
  frameCount: 0,
  imageFrameCount: 0,
  frameContentType: null,
};

export type PatternDialogState = {
  open: boolean;
  type: 'element' | 'style';
  textStyle: Partial<TextStyle>;
  paragraphStyle: Partial<ParagraphStyle>;
  frameData: FrameData | null;
  position: FramePosition | null;
  pageData: DocumentData | null;
};

/**
 * 요소/스타일 패턴 저장 요청 페이로드.
 *
 * `@publix/layout-editor`는 정규화된 패턴 데이터만 구성하고,
 * 실제 저장 API 호출(예: 신문 호스트의 `mediaUid` 포함 `/editor/page-pattern` POST)은
 * 호스트가 주입한 `onSavePattern` 콜백이 담당한다.
 */
export type SavePatternRequest =
  | {
    type: 'ELEMENT';
    title: string;
    description: string;
    position: FramePosition;
    pageData: FrameData;
  }
  | {
    type: 'TEXTSTYLE';
    title: string;
    description: string;
    pageData: {
      textStyle: Partial<TextStyle>;
      paragraphStyle: Partial<ParagraphStyle>;
    };
  };

export type UseEditorContextMenuOptions = {
  editManager: React.RefObject<EditManager | null>;
  rootRef: React.RefObject<HTMLElement | null>;
  selectedLayoutsRef: React.RefObject<readonly LayoutElement[]>;
  syncPageDataFromElement: () => void;
  /** undo 스택에 현재 상태 push. 위치모드/영역맞춤/표편집 변경 후 호출된다. */
  pushSnapshot: () => void;
  recomputeSelectionFrameStyle: (layouts: readonly LayoutElement[]) => void;
  role: LayoutEditorRole;
  isReady: boolean;
  onDeleteRequest: () => void;
  /** 컨텍스트 메뉴에서 z-index 순서 변경 시 호출. */
  onZIndexOrderChange: (order: ZIndexOrder) => void;
  /** 요소/스타일 패턴 저장 핸들러 (호스트 주입). */
  onSavePattern?: (request: SavePatternRequest) => Promise<void>;
  pageData: DocumentData;
  /** 셀 병합 가능 여부. range/all 모드에서 2개 이상 셀 선택 시 true. */
  canMerge: boolean;
  /** 셀 분할 가능 여부. 포커스 셀이 병합된 셀(colspan/rowspan > 1)일 때 true. */
  canUnmerge: boolean;
  /** 열 너비/행 높이 균등분할 가능 여부. range 모드일 때 true. */
  canEqualize: boolean;
  /** 셀 병합 콜백. */
  onMerge: () => void;
  /** 셀 분할 콜백. */
  onUnmerge: () => void;
  /** 열 너비 균등분할 콜백. */
  onEqualizeColWidth: () => void;
  /** 행 높이 균등분할 콜백. */
  onEqualizeRowHeight: () => void;
  /** 가상화(parked)된 면을 마운트하는 함수 (스레드 체인 이동 시). */
  ensureSpreadMounted?: (pageId: string) => void;
  /** 문단 id → 소속 페이지 id 해석 함수 (스레드 체인 이동 시). */
  resolveThreadPageId?: (frameId: string) => string | null;
  onOverrideMasterFrame?: (pageId: string, masterOriginId: string) => void;
  onOverrideAllMasterFrames?: (pageId: string) => void;
  onDetachMasterFrame?: (pageId: string, frameId: string) => void;
  onReapplyMasterLayout?: (pageId: string) => void;
  /** 페이지별 잠금 해제 가능 항목 보유 여부 맵 */
  pageOverridableMap?: ReadonlyMap<string, boolean>;
  /** 페이지별 로컬 Override 보유 여부 맵 */
  pageOverriddenMap?: ReadonlyMap<string, boolean>;
  /** 마스터 편집 모드 여부 (프레임 우클릭 메뉴에 마스터 레이어 설정 노출). */
  isMasterEditing?: boolean;
  /** 정렬·분배 액션 파사드 (useAlignActions). 미지정 시 기준 라디오 미노출. */
  alignActions?: UseAlignActionsResult;
};

export type UseEditorContextMenuResult = {
  open: boolean;
  anchorRect: DOMRect | null;
  items: ContextMenuItemDescriptor[];
  onClose: () => void;
  patternDialog: PatternDialogState;
  closePatternDialog: () => void;
  submitElementPattern: (title: string, description: string) => Promise<void>;
  submitStylePattern: (title: string, description: string) => Promise<void>;
  tableDeleteConfirm: { type: 'row' | 'col'; td: HTMLElement } | null;
  onTableDeleteConfirm: () => void;
  onTableDeleteCancel: () => void;
  /** 글자 스타일 다이얼로그 열림 상태. */
  textStyleDialogOpen: boolean;
  /** 글자 스타일 다이얼로그 열림 상태 변경. */
  onTextStyleDialogOpenChange: (open: boolean) => void;
  /** 단 설정 다이얼로그 열림 상태. */
  columnSettingDialogOpen: boolean;
  /** 단 설정 다이얼로그 열림 상태 변경. */
  onColumnSettingDialogOpenChange: (open: boolean) => void;
  /** 프레임 스타일 다이얼로그 열림 상태. */
  frameStyleDialogOpen: boolean;
  /** 프레임 스타일 다이얼로그 열림 상태 변경. */
  onFrameStyleDialogOpenChange: (open: boolean) => void;
  /** 이미지 스타일 다이얼로그 열림 상태. */
  imageStyleDialogOpen: boolean;
  /** 이미지 스타일 다이얼로그 열림 상태 변경. */
  onImageStyleDialogOpenChange: (open: boolean) => void;
  /** 셀 스타일 다이얼로그 열림 상태. */
  tdStyleDialogOpen: boolean;
  /** 셀 스타일 다이얼로그 열림 상태 변경. */
  onTdStyleDialogOpenChange: (open: boolean) => void;
  /** 우클릭 시점에 캡처한 다이얼로그 초기값 스냅샷. */
  dialogSnapshot: ContextMenuDialogSnapshot;
};

/**
 * LayoutEditor의 우클릭 컨텍스트 메뉴를 관리하는 훅.
 *
 * - EditManager `contextMenu` 이벤트를 구독하여 우클릭 시 메뉴를 연다.
 * - 브라우저 기본 contextmenu를 차단한다.
 * - lock된 프레임, 빈 공간, document 우클릭은 무시한다.
 * - 역할/position 변경 시 멀티 선택이면 모든 선택된 프레임에 적용한다.
 * - '선택 안함' 역할 옵션, 위치 모드, 순서이동, 표 편집(셀 병합/분할/균등분할), 삭제, 단일 선택 시 위치/크기 정보를 표시한다.
 * - 표 편집 항목 중 병합/분할/균등분할은 발동 조건(canMerge/canUnmerge/canEqualize)을 만족할 때만 표시된다.
 * - 삽입 후 메뉴는 `useInsertContextMenu` 훅이 담당한다.
 */
export const useEditorContextMenu = ({
  editManager,
  rootRef,
  selectedLayoutsRef,
  syncPageDataFromElement,
  pushSnapshot,
  recomputeSelectionFrameStyle,
  role,
  isReady,
  onDeleteRequest,
  onZIndexOrderChange,
  onSavePattern,
  pageData,
  canMerge,
  canUnmerge,
  canEqualize,
  onMerge,
  onUnmerge,
  onEqualizeColWidth,
  onEqualizeRowHeight,
  ensureSpreadMounted,
  resolveThreadPageId,
  onOverrideMasterFrame,
  onOverrideAllMasterFrames,
  onDetachMasterFrame,
  onReapplyMasterLayout,
  pageOverridableMap,
  pageOverriddenMap,
  isMasterEditing = false,
  alignActions,
}: UseEditorContextMenuOptions): UseEditorContextMenuResult => {
  const enabled = role === 'layout' || role === 'template' || role === 'header';
  const features = useEditorFeatures();
  const [open, setOpen] = React.useState(false);
  const [anchorRect, setAnchorRect] = React.useState<DOMRect | null>(null);
  const targetRef = React.useRef<EditorContextMenuTarget>(null);
  const footnoteIdRef = React.useRef<string | null>(null);
  const crossReferenceIdRef = React.useRef<string | null>(null);
  const masterOverrideRef = React.useRef<{ pageId: string; masterOriginId: string; allowMasterOverride: boolean } | null>(null);
  const [contentType, setContentType] = React.useState<'frame' | 'text-frame' | 'image' | 'table'>('frame');
  const [singleSelection, setSingleSelection] = React.useState(false);
  const [tableDeleteConfirm, setTableDeleteConfirm] = React.useState<{ type: 'row' | 'col'; td: HTMLElement } | null>(null);
  const [dialogSnapshot, setDialogSnapshot] = React.useState<ContextMenuDialogSnapshot>(EMPTY_SNAPSHOT);

  /**
   * 우클릭 시점 선택 대상에서 다이얼로그 초기값을 추출한다.
   *
   * contextMenu 이벤트가 선택을 갱신한 뒤 디스패치되므로
   * `detail.selectedLayouts`가 그 시점의 선택 상태이다. 텍스트/단 설정은
   * 문단 전체 공통 스타일 경로(`getCommonStyleInRange(0, 전체)`)로 계산하므로
   * 텍스트 편집 포커스 여부와 무관하게 동일한 값이 나온다.
   *
   * @param layouts - contextMenu detail의 선택 레이아웃 배열
   * @returns 다이얼로그 5종(Text/Column/Frame/Image/Td) 초기값 스냅샷
   */
  const captureDialogSnapshot = (layouts: readonly LayoutElement[]): ContextMenuDialogSnapshot => {
    const textFrameLayouts = resolveTextFramesFromLayouts(layouts);
    const tds = resolveTdsFromLayouts(layouts);
    const columnExtract = textFrameLayouts.length > 0
      ? recomputeSelectionColumnSetting(textFrameLayouts)
      : undefined;
    const frameLayouts = layouts.filter(
      (l): l is LayoutFrameElement => l instanceof LayoutFrameElement,
    );
    const styleNameInfo = textFrameLayouts.length > 0
      ? recomputeSelectionStyleName(textFrameLayouts)
      : { styleName: undefined, mixed: false };
    const styleNameOverride =
      styleNameInfo.styleName !== undefined &&
      styleNameInfo.styleName !== null &&
      textFrameLayouts.some((tf) => {
        if (tf.model) {
          return tf.model.getCommonBlockStyleNameInRange(0, tf.model.plainText.length).hasOverride;
        }
        return Object.keys(tf.textStyle ?? {}).length > 0 || Object.keys(tf.paragraphStyle ?? {}).length > 0;
      });
    const manager = editManager.current;
    const curStyle = manager?.currentStyle ?? null;
    const selNorm = curStyle !== null ? manager?.selection?.normalized() : undefined;
    const hasTextSelection = selNorm !== undefined && selNorm.start.textOffset < selNorm.end.textOffset;
    const characterStyleName = hasTextSelection ? curStyle?.characterStyleName : undefined;
    const characterStyleNameMixed = hasTextSelection ? (curStyle?.characterStyleNameMixed ?? false) : false;
    const characterStyleNameOverride = hasTextSelection ? (curStyle?.characterStyleNameOverride ?? false) : false;
    return {
      textStyle: textFrameLayouts.length > 0 ? recomputeSelectionTextStyle(textFrameLayouts) : undefined,
      paragraphStyle: textFrameLayouts.length > 0 ? recomputeSelectionParagraphStyle(textFrameLayouts) : undefined,
      styleName: styleNameInfo.styleName,
      styleNameMixed: styleNameInfo.mixed,
      styleNameOverride,
      characterStyleName,
      characterStyleNameMixed,
      characterStyleNameOverride,
      characterStyleDisabled: !hasTextSelection,
      columnSetting: columnExtract?.setting,
      editableWidth: columnExtract?.editableWidth,
      frameStyle: computeSelectionFrameStyle(frameLayouts),
      frameDimensions: computeFrameDimensions(frameLayouts),
      imageStyle: computeSelectionImageStyle(layouts),
      tdStyle: computeSelectionTdStyle(tds),
      selectedTds: tds,
      selectionKey: buildSelectionKey(layouts),
      textFrameFrameCount: layouts.filter((l) => l instanceof LayoutFrameElement && l.contentType === 'text-frame').length,
      frameCount: frameLayouts.length,
      imageFrameCount: layouts.filter((l) => l instanceof LayoutFrameElement && l.contentType === 'image').length,
      frameContentType: frameLayouts.length === 1 ? frameLayouts[0]!.contentType : null,
    };
  };

  // ── EditManager contextMenu 이벤트 구독 ──────────────────────────
  // lock된 프레임는 무시하고, 빈 공간/document 우클릭도 무시한다.
  React.useEffect(() => {
    if (!enabled) return;
    const manager = editManager.current;
    if (!manager) return;
    const handleContextMenu = (event: EditManagerEvent): void => {
      const detail = event.contextMenuDetail;
      if (!detail) return;
      footnoteIdRef.current = detail.footnoteId ?? null;
      crossReferenceIdRef.current = detail.crossReferenceId ?? null;
      const originId = detail.rootMasterOriginId ?? detail.masterOriginId;
      if (originId && detail.pageId && onOverrideMasterFrame) {
        masterOverrideRef.current = {
          pageId: detail.pageId,
          masterOriginId: originId,
          allowMasterOverride: detail.allowMasterOverride !== false,
        };
        targetRef.current = null;
        setAnchorRect(new DOMRect(detail.mouseX, detail.mouseY, 0, 0));
        setOpen(true);
        return;
      }
      masterOverrideRef.current = null;
      const target = detail.element;
      if (!target) return;
      if (target instanceof LayoutTableCellElement) {
        const innerFrame = target.items[0];
        if (!innerFrame) return;
        if (innerFrame.lock) return;
        const tableEl = target.closest('x-layout-table') as LayoutTableElement | null;
        const kc = tableEl?.keyboardController;
        if (kc && !kc.getSelectedCells().some((c) => c === target)) {
          kc.selectCell(target);
        }
        targetRef.current = innerFrame;
        const ct = innerFrame.contentType;
        setAnchorRect(new DOMRect(detail.mouseX, detail.mouseY, 0, 0));
        setContentType(ct === null ? 'frame' : ct);
        setSingleSelection(detail.selectedLayouts.length === 1);
        setDialogSnapshot(captureDialogSnapshot(detail.selectedLayouts));
        setOpen(true);
        return;
      }
      if (!(target instanceof LayoutFrameElement)) return;
      if (target.lock) return;
      const ct = target.contentType;
      if (ct !== 'image' && ct !== 'text-frame' && ct !== 'table' && ct !== null) return;
      const td = target.closest('x-layout-td');
      if (td && td instanceof LayoutTableCellElement) {
        const tableEl = td.closest('x-layout-table') as LayoutTableElement | null;
        const kc = tableEl?.keyboardController;
        if (kc && !kc.getSelectedCells().some((c) => c === td)) {
          kc.selectCell(td);
        }
      }
      targetRef.current = target;
      setAnchorRect(new DOMRect(detail.mouseX, detail.mouseY, 0, 0));
      setContentType(ct === null ? 'frame' : ct);
      setSingleSelection(detail.selectedLayouts.length === 1);
      setDialogSnapshot(captureDialogSnapshot(detail.selectedLayouts));
      setOpen(true);
    };
    manager.addEventListener('contextMenu', handleContextMenu);
    return () => {
      manager.removeEventListener('contextMenu', handleContextMenu);
    };
  }, [editManager, enabled, onOverrideMasterFrame]);

  // ── 브라우저 기본 contextmenu 차단 ────────────────────────────────
  React.useEffect(() => {
    if (!enabled || !isReady) return;
    const root = rootRef.current;
    if (!root) return;
    const handle = (e: MouseEvent): void => { e.preventDefault(); };
    root.addEventListener('contextmenu', handle);
    return () => { root.removeEventListener('contextmenu', handle); };
  }, [enabled, isReady, rootRef]);

  // ── 핸들러 ──────────────────────────────────────────────────────
  const close = React.useCallback((): void => {
    targetRef.current = null;
    footnoteIdRef.current = null;
    crossReferenceIdRef.current = null;
    setOpen(false);
    setAnchorRect(null);
    setSingleSelection(false);
  }, []);

  const applyRole = React.useCallback((frameRole: FrameRole): void => {
    const target = targetRef.current;
    targetRef.current = null;
    setOpen(false);
    setAnchorRect(null);
    if (!target) return;
    const targets = selectedLayoutsRef.current.length > 0 ? selectedLayoutsRef.current : [target];
    for (const t of targets) {
      if (t instanceof LayoutFrameElement) t.role = frameRole;
    }
    syncPageDataFromElement();
    recomputeSelectionFrameStyle(targets);
  }, [selectedLayoutsRef, syncPageDataFromElement, recomputeSelectionFrameStyle]);

  const applyPosition = React.useCallback((position: FramePosition): void => {
    const target = targetRef.current;
    if (!target) { close(); return; }
    const targets = selectedLayoutsRef.current.length > 0 ? selectedLayoutsRef.current : [target];
    const lockupManager = editManager.current as (EditManager & {
      getLockupState?: () => { uid: string } | null;
      convertLockupPosition?: (uid: string, targetPosition: FramePosition) => boolean;
    }) | null;
    const lockup = lockupManager?.getLockupState?.();
    if (lockup && lockupManager?.convertLockupPosition?.(lockup.uid, position)) {
      // lockupChange 리스너가 스냅샷을 push한다 — 이중 push 금지.
      syncPageDataFromElement();
      recomputeSelectionFrameStyle(targets);
      close();
      return;
    }
    for (const t of targets) {
      if (!(t instanceof LayoutFrameElement)) continue;
      if (t.position !== position) t.convertPosition(position);
    }
    syncPageDataFromElement();
    pushSnapshot();
    recomputeSelectionFrameStyle(targets);
    close();
  }, [editManager, selectedLayoutsRef, syncPageDataFromElement, pushSnapshot, recomputeSelectionFrameStyle, close]);

  const applyMasterLayer = React.useCallback((layer: 'underlay' | 'overlay'): void => {
    const target = targetRef.current;
    if (!target) { close(); return; }
    const targets = selectedLayoutsRef.current.length > 0 ? selectedLayoutsRef.current : [target];
    for (const t of targets) {
      if (!(t instanceof LayoutFrameElement)) continue;
      t.masterLayer = layer;
    }
    syncPageDataFromElement();
    pushSnapshot();
    recomputeSelectionFrameStyle(targets);
    close();
  }, [selectedLayoutsRef, syncPageDataFromElement, pushSnapshot, recomputeSelectionFrameStyle, close]);

  const applyAllowMasterOverride = React.useCallback((allow: boolean): void => {
    const target = targetRef.current;
    if (!target) { close(); return; }
    const targets = selectedLayoutsRef.current.length > 0 ? selectedLayoutsRef.current : [target];
    for (const t of targets) {
      if (!(t instanceof LayoutFrameElement)) continue;
      t.allowMasterOverride = allow;
    }
    syncPageDataFromElement();
    pushSnapshot();
    recomputeSelectionFrameStyle(targets);
    close();
  }, [selectedLayoutsRef, syncPageDataFromElement, pushSnapshot, recomputeSelectionFrameStyle, close]);

  const applyPrimaryFlow = React.useCallback((flow: 'text' | 'image' | undefined): void => {
    const target = targetRef.current;
    if (!target) { close(); return; }
    target.primaryFlow = flow;
    syncPageDataFromElement();
    pushSnapshot();
    recomputeSelectionFrameStyle([target]);
    close();
  }, [syncPageDataFromElement, pushSnapshot, recomputeSelectionFrameStyle, close]);

  /**
   * 선택된 프레임들을 부모 영역 기준으로 확장하거나 밀어 붙인다.
   *
   * - `expandHorizontal`: left=0, 너비=최대 (좌우 확장)
   * - `expandVertical`: top=0, 높이=최대 (상하 확장)
   * - `expandArea`: left=0, top=0, 너비·높이=최대 (영역 확장)
   * - `pushLeft` / `pushRight`: 좌측/우측 끝으로 이동
   * - `pushTop` / `pushBottom`: 상단/하단 끝으로 이동
   *
   * static 위치 모드에서는 컬럼 인덱스/라인 인덱스 단위로,
   * absolute 위치 모드에서는 mm 단위로 동작한다.
   *
   * @param mode - 확장/밀기 모드
   * @example
   * // 선택된 모든 프레임를 좌우로 최대 확장
   * applyExpandPush('expandHorizontal');
   */
  const applyExpandPush = React.useCallback((mode: 'expandHorizontal' | 'expandVertical' | 'expandArea' | 'pushLeft' | 'pushRight' | 'pushTop' | 'pushBottom'): void => {
    const target = targetRef.current;
    if (!target) { close(); return; }
    const targets = selectedLayoutsRef.current.length > 0 ? selectedLayoutsRef.current : [target];
    for (const t of targets) {
      if (!(t instanceof LayoutFrameElement)) continue;
      const parentModel = t.parentModel;
      if (!parentModel) continue;
      const isAbsolute = t.position === 'absolute';
      const { editableWidth, editableHeight, contentHeight, columnCount, lineHeight } = parentModel;
      const maxLines = Math.floor(editableHeight / lineHeight);

      switch (mode) {
        case 'expandHorizontal':
          t.left = 0;
          t.width = isAbsolute ? editableWidth : columnCount;
          break;
        case 'expandVertical':
          t.top = 0;
          t.height = isAbsolute ? contentHeight : maxLines;
          break;
        case 'expandArea':
          t.left = 0;
          t.top = 0;
          t.width = isAbsolute ? editableWidth : columnCount;
          t.height = isAbsolute ? contentHeight : maxLines;
          break;
        case 'pushLeft':
          t.left = 0;
          break;
        case 'pushRight':
          t.left = Math.max(0, (isAbsolute ? editableWidth : columnCount) - t.width);
          break;
        case 'pushTop':
          t.top = 0;
          break;
        case 'pushBottom':
          t.top = Math.max(0, (isAbsolute ? contentHeight : maxLines - 1) - t.height);
          break;
      }
    }
    syncPageDataFromElement();
    pushSnapshot();
    recomputeSelectionFrameStyle(targets);
    close();
  }, [selectedLayoutsRef, syncPageDataFromElement, pushSnapshot, recomputeSelectionFrameStyle, close]);

  const handleDelete = React.useCallback((): void => {
    close();
    onDeleteRequest();
  }, [close, onDeleteRequest]);

  const handleZIndexOrder = React.useCallback((order: ZIndexOrder): void => {
    close();
    onZIndexOrderChange(order);
  }, [close, onZIndexOrderChange]);

  const handleCreateLockup = React.useCallback((): void => {
    const state = deriveLockupActionState(editManager, selectedLayoutsRef.current);
    if (!state.canCreate) return;
    state.manager?.createLockup?.(state.memberIds);
    close();
  }, [editManager, selectedLayoutsRef, close]);

  const handleDisbandLockup = React.useCallback((): void => {
    const state = deriveLockupActionState(editManager, selectedLayoutsRef.current);
    if (!state.lockup) return;
    state.manager?.disbandLockup?.(state.lockup.uid);
    close();
  }, [editManager, selectedLayoutsRef, close]);

  const handleMerge = React.useCallback((): void => {
    close();
    onMerge();
  }, [close, onMerge]);

  const handleUnmerge = React.useCallback((): void => {
    close();
    onUnmerge();
  }, [close, onUnmerge]);

  const handleEqualizeColWidth = React.useCallback((): void => {
    close();
    onEqualizeColWidth();
  }, [close, onEqualizeColWidth]);

  const handleEqualizeRowHeight = React.useCallback((): void => {
    close();
    onEqualizeRowHeight();
  }, [close, onEqualizeRowHeight]);

  const findTableKeyboardController = React.useCallback((td: HTMLElement): TableKeyboardController | null => {
    let el: Element | null = td;
    while (el) {
      if (el instanceof LayoutTableElement) {
        return el.keyboardController;
      }
      el = el.parentElement;
    }
    return null;
  }, []);

  const handleTableInsert = React.useCallback((action: 'insertRowAbove' | 'insertRowBelow' | 'insertColLeft' | 'insertColRight'): void => {
    const target = targetRef.current;
    close();
    if (!target) return;
    const td = target.closest('x-layout-td') as HTMLElement | null;
    if (!td) return;
    const kc = findTableKeyboardController(td);
    if (!kc) return;
    kc[action]();
    syncPageDataFromElement();
    pushSnapshot();
  }, [close, findTableKeyboardController, syncPageDataFromElement, pushSnapshot]);

  const handleTableDeleteRequest = React.useCallback((type: 'row' | 'col'): void => {
    const target = targetRef.current;
    close();
    if (!target) return;
    const td = target.closest('x-layout-td') as HTMLElement | null;
    if (!td) return;
    setTableDeleteConfirm({ type, td });
  }, [close]);

  const handleTableDeleteConfirm = React.useCallback((): void => {
    const pending = tableDeleteConfirm;
    setTableDeleteConfirm(null);
    if (!pending) return;
    const kc = findTableKeyboardController(pending.td);
    if (!kc) return;
    if (pending.type === 'row') kc.deleteRow();
    else kc.deleteCol();
    syncPageDataFromElement();
    pushSnapshot();
  }, [tableDeleteConfirm, findTableKeyboardController, syncPageDataFromElement, pushSnapshot]);

  const [patternDialog, setPatternDialog] = React.useState<PatternDialogState>({
    open: false,
    type: 'element',
    textStyle: {},
    paragraphStyle: {},
    frameData: null,
    position: null,
    pageData: null,
  });
  const patternTargetRef = React.useRef<EditorContextMenuTarget>(null);

  const [textStyleDialogOpen, setTextStyleDialogOpen] = React.useState(false);
  const [columnSettingDialogOpen, setColumnSettingDialogOpen] = React.useState(false);
  const [frameStyleDialogOpen, setFrameStyleDialogOpen] = React.useState(false);
  const [imageStyleDialogOpen, setImageStyleDialogOpen] = React.useState(false);
  const [tdStyleDialogOpen, setTdStyleDialogOpen] = React.useState(false);

  const handleOpenTextStyleDialog = React.useCallback((): void => {
    close();
    setTextStyleDialogOpen(true);
  }, [close]);

  const handleOpenColumnSettingDialog = React.useCallback((): void => {
    close();
    setColumnSettingDialogOpen(true);
  }, [close]);

  const handleOpenFrameStyleDialog = React.useCallback((): void => {
    close();
    setFrameStyleDialogOpen(true);
  }, [close]);

  const handleOpenImageStyleDialog = React.useCallback((): void => {
    close();
    setImageStyleDialogOpen(true);
  }, [close]);

  const handleOpenTdStyleDialog = React.useCallback((): void => {
    close();
    setTdStyleDialogOpen(true);
  }, [close]);

  const closePatternDialog = React.useCallback((): void => {
    setPatternDialog((prev) => ({ ...prev, open: false }));
    patternTargetRef.current = null;
  }, []);

  const handleSaveElementPattern = React.useCallback((): void => {
    const target = targetRef.current;
    close();
    if (!target) return;
    patternTargetRef.current = target;
    const frameData = target.data;
    const normalizedFrameData = normalizePatternFrameData(frameData);
    setPatternDialog({
      open: true,
      type: 'element',
      textStyle: {},
      paragraphStyle: {},
      frameData: normalizedFrameData,
      position: target.position,
      pageData,
    });
  }, [close, pageData]);

  const handleSaveStylePattern = React.useCallback((): void => {
    const target = targetRef.current;
    close();
    if (!target) return;
    const textFrame = resolveTextFrameFromLayout(target);
    if (!textFrame) return;
    patternTargetRef.current = target;
    const mergedTextStyle = mergeTextStyle(textFrame);
    const mergedParagraphStyle = mergeParagraphStyle(textFrame);
    setPatternDialog({
      open: true,
      type: 'style',
      textStyle: mergedTextStyle,
      paragraphStyle: mergedParagraphStyle,
      frameData: null,
      position: null,
      pageData: null,
    });
  }, [close]);

  const submitElementPattern = React.useCallback(async (title: string, description: string): Promise<void> => {
    const target = patternTargetRef.current;
    if (!target || !onSavePattern) return;
    const position = target.position;
    const pageData = normalizePatternFrameData(target.data);
    await onSavePattern({
      type: 'ELEMENT',
      title,
      description,
      position,
      pageData,
    });
    closePatternDialog();
  }, [onSavePattern, closePatternDialog]);

  const submitStylePattern = React.useCallback(async (title: string, description: string): Promise<void> => {
    if (!onSavePattern) return;
    const { textStyle, paragraphStyle } = patternDialog;
    await onSavePattern({
      type: 'TEXTSTYLE',
      title,
      description,
      pageData: { textStyle, paragraphStyle },
    });
    closePatternDialog();
  }, [onSavePattern, patternDialog, closePatternDialog]);

  const handleThreadUnlink = React.useCallback((): void => {
    const manager = editManager.current;
    const target = targetRef.current;
    const para = target ? resolveTextFrameFromLayout(target) : null;
    close();
    if (manager && para) manager.unlinkTextFrame(para);
  }, [editManager, close]);

  const handleThreadSplit = React.useCallback((): void => {
    const manager = editManager.current;
    const target = targetRef.current;
    const para = target ? resolveTextFrameFromLayout(target) : null;
    close();
    if (manager && para) manager.splitThread(para, 'after');
  }, [editManager, close]);

  const handleThreadLinkSelected = React.useCallback((): void => {
    const manager = editManager.current;
    const frames = selectedLayoutsRef.current.filter(
      (layout): layout is LayoutFrameElement => layout instanceof LayoutFrameElement,
    );
    close();
    if (!manager || frames.length < 2) return;
    for (let i = 1; i < frames.length; i++) {
      const ok = manager.linkTextFrames(frames[i - 1]!, frames[i]!);
      if (!ok) break;
    }
  }, [editManager, close, selectedLayoutsRef]);

  const handleThreadNavigate = React.useCallback((direction: 'prev' | 'next'): void => {
    const manager = editManager.current;
    const target = targetRef.current;
    const para = target ? resolveTextFrameFromLayout(target) : null;
    const state = manager && para ? manager.getThreadState(para) : null;
    close();
    if (!manager || !state) return;
    const targetId = direction === 'prev' ? state.prevId : state.nextId;
    if (!targetId) return;
    const pageId = resolveThreadPageId?.(targetId);
    if (pageId) ensureSpreadMounted?.(pageId);
    const frame = document.getElementById(targetId)?.parentElement as LayoutFrameElement | null;
    if (!frame) return;
    manager.selectLayout(frame);
    frame.scrollIntoView({ block: 'center' });
  }, [editManager, close, ensureSpreadMounted, resolveThreadPageId]);

  // ── 메뉴 항목 memo ───────────────────────────────────────────────
  // 우클릭 메뉴: 역할(선택 안함 포함) + 위치 모드 + 삭제 + 단일 선택 시 정보 표시.
  // 멀티 선택이면 모든 프레임의 역할/position이 같을 때만 체크 표시한다.
  const items = React.useMemo<ContextMenuItemDescriptor[]>(() => {
    if (!open) return [];
    if (masterOverrideRef.current && onOverrideMasterFrame) {
      const info = masterOverrideRef.current;
      if (!info.allowMasterOverride) {
        const blockedMenu: ContextMenuItemDescriptor[] = [
          {
            type: 'item',
            label: '마스터에서 고정된 항목 (잠금 해제 불가)',
            disabled: true,
            onSelect: (): void => { },
          },
        ];
        if (onOverrideAllMasterFrames && Boolean(pageOverridableMap?.get(info.pageId))) {
          blockedMenu.push({
            type: 'item',
            label: '페이지의 모든 마스터 항목 잠금 해제',
            shortcut: ['Ctrl', 'Alt', 'Shift', 'L'],
            onSelect: (): void => {
              onOverrideAllMasterFrames(info.pageId);
              setOpen(false);
            },
          });
        }
        return blockedMenu;
      }

      const projectedMenu: ContextMenuItemDescriptor[] = [
        {
          type: 'item',
          label: '마스터 항목 잠금 해제',
          onSelect: (): void => {
            onOverrideMasterFrame(info.pageId, info.masterOriginId);
            setOpen(false);
          },
        },
      ];
      if (onDetachMasterFrame) {
        projectedMenu.push({
          type: 'item',
          label: '마스터에서 즉시 분리',
          onSelect: (): void => {
            onDetachMasterFrame(info.pageId, info.masterOriginId);
            setOpen(false);
          },
        });
      }
      if (onOverrideAllMasterFrames && Boolean(pageOverridableMap?.get(info.pageId))) {
        projectedMenu.push({
          type: 'item',
          label: '페이지의 모든 마스터 항목 잠금 해제',
          shortcut: ['Ctrl', 'Alt', 'Shift', 'L'],
          onSelect: (): void => {
            onOverrideAllMasterFrames(info.pageId);
            setOpen(false);
          },
        });
      }
      if (onReapplyMasterLayout && pageOverriddenMap?.get(info.pageId)) {
        projectedMenu.push({
          type: 'item',
          label: '내용 유지한 채 마스터 레이아웃 재적용',
          onSelect: (): void => {
            onReapplyMasterLayout(info.pageId);
            setOpen(false);
          },
        });
      }
      return projectedMenu;
    }
    const baseOptions = getBaseRoleOptions(contentType);
    // 우클릭 메뉴에만 '선택 안함' 옵션을 맨 앞에 추가
    const options = [NONE_ROLE_OPTION, ...baseOptions];
    const target = targetRef.current;
    const selected = selectedLayoutsRef.current.filter(
      (l): l is LayoutFrameElement => l instanceof LayoutFrameElement,
    );
    const currentRole = target
      ? (selected.length > 0
        ? (selected.every((b) => b.role === selected[0]!.role) ? selected[0]!.role : 'none')
        : target.role)
      : 'none';
    const lockupActionState = deriveLockupActionState(editManager, selected);
    const lockupState = lockupActionState.lockup;
    const hasLockupMember = lockupActionState.hasLockupMember;
    const canCreateLockup = lockupActionState.canCreate;

    const roleItems = buildRoleMenuItems(contentType, options, currentRole, applyRole);
    const menuItems: ContextMenuItemDescriptor[] = (lockupState || hasLockupMember)
      ? roleItems.map((item) => {
        if (item.type === 'separator' || item.type === 'label') return item;
        return { ...item, disabled: true };
      })
      : roleItems;

    if (target) {
      const currentPosition = selected.length > 0
        ? (selected.every((b) => b.position === selected[0]!.position) ? selected[0]!.position : null)
        : target.position;
      const td = target.closest('x-layout-td');
      menuItems.push(
        { type: 'separator' },
        {
          type: 'submenu',
          label: '위치모드',
          disabled: hasLockupMember,
          items: BOX_POSITION_OPTIONS.map((option) => ({
            type: 'radio' as const,
            label: option.label,
            checked: currentPosition === option.value,
            onSelect: () => { applyPosition(option.value); },
          })),
        },
      );

      if (!td) {
        menuItems.push(
          { type: 'separator' },
          {
            type: 'submenu',
            label: '순서이동',
            disabled: hasLockupMember && !lockupState,
            items: [
              { type: 'item', label: '맨 앞으로', shortcut: ['Ctrl', 'Shift', ']'], onSelect: () => handleZIndexOrder('bring-to-front') },
              { type: 'item', label: '맨 뒤로', shortcut: ['Ctrl', 'Shift', '['], onSelect: () => handleZIndexOrder('send-to-back') },
              { type: 'item', label: '앞으로', shortcut: ['Ctrl', ']'], onSelect: () => handleZIndexOrder('bring-forward') },
              { type: 'item', label: '뒤로', shortcut: ['Ctrl', '['], onSelect: () => handleZIndexOrder('send-backward') },
            ],
          },
          {
            type: 'submenu',
            label: '영역맞춤',
            disabled: lockupState !== null || hasLockupMember,
            items: [
              { type: 'item', label: '좌우 확장', onSelect: () => applyExpandPush('expandHorizontal') },
              { type: 'item', label: '상하 확장', onSelect: () => applyExpandPush('expandVertical') },
              { type: 'item', label: '영역 확장', onSelect: () => applyExpandPush('expandArea') },
              { type: 'separator' },
              { type: 'item', label: '좌측으로 밀기', onSelect: () => applyExpandPush('pushLeft') },
              { type: 'item', label: '우측으로 밀기', onSelect: () => applyExpandPush('pushRight') },
              { type: 'item', label: '상단으로 밀기', onSelect: () => applyExpandPush('pushTop') },
              { type: 'item', label: '하단으로 밀기', onSelect: () => applyExpandPush('pushBottom') },
            ],
          },
        );

        if (features.alignAndDistribute !== false) {
          const alignCapability = editManager.current?.getAlignCapability();
          const canAlign = alignCapability?.canAlign ?? false;
          const canDistribute = alignCapability?.canDistribute ?? false;
          const canDistributeSpacing = alignCapability?.canDistributeSpacing ?? false;
          const canUseKeyObject = alignCapability?.canUseKeyObject ?? false;
          const unitCount = alignCapability?.unitCount ?? 0;
          const reference = alignActions?.reference ?? 'auto';
          const spacingEnabled = alignActions?.spacingEnabled ?? false;
          const spaceDisabled = spacingEnabled ? !canDistributeSpacing : !canDistribute;

          const alignItem = (label: string, kind: 'left' | 'center-x' | 'right' | 'top' | 'center-y' | 'bottom'): ContextMenuItemDescriptor => ({
            type: 'item',
            label,
            disabled: !canAlign || (reference === 'selection' && unitCount < 2),
            onSelect: () => { if (alignActions) alignActions.align(kind); else editManager.current?.alignSelectedLayouts(kind); },
          });
          const distributeItem = (label: string, kind: 'center-x' | 'center-y' | 'space-x' | 'space-y', isSpace: boolean): ContextMenuItemDescriptor => ({
            type: 'item',
            label,
            disabled: alignCapability
              ? isDistributeActionDisabled(isSpace, reference, spacingEnabled, alignCapability)
              : (isSpace ? spaceDisabled : !canDistribute),
            onSelect: () => { if (alignActions) alignActions.distribute(kind); else editManager.current?.distributeSelectedLayouts(kind); },
          });

          const referenceItems: ContextMenuItemDescriptor[] = alignActions
            ? ALIGN_REFERENCE_OPTIONS.map(option => ({
              type: 'radio',
              label: option.label,
              checked: alignActions.reference === option.value,
              disabled: isAlignReferenceDisabled(option.value, alignActions.capability),
              onSelect: () => alignActions.setReference(option.value),
            }))
            : [];

          menuItems.push(
            { type: 'separator' },
            {
              type: 'submenu',
              label: '정렬 및 분배',
              disabled: !canAlign && !canDistribute,
              items: [
                alignItem('왼쪽 맞춤', 'left'),
                alignItem('수평 가운데 맞춤', 'center-x'),
                alignItem('오른쪽 맞춤', 'right'),
                alignItem('위쪽 맞춤', 'top'),
                alignItem('수직 가운데 맞춤', 'center-y'),
                alignItem('아래쪽 맞춤', 'bottom'),
                { type: 'separator' },
                distributeItem('수평 가운데 분배', 'center-x', false),
                distributeItem('수직 가운데 분배', 'center-y', false),
                distributeItem('수평 간격 분배', 'space-x', true),
                distributeItem('수직 간격 분배', 'space-y', true),
                ...(referenceItems.length > 0 ? [{ type: 'separator' } as ContextMenuItemDescriptor, ...referenceItems] : []),
              ],
            },
          );
          if (canUseKeyObject && target) {
            const unitId = target.lockupId ?? target.id ?? null;
            const isKey = alignCapability?.keyObjectId != null && alignCapability.keyObjectId === unitId;
            menuItems.push(
              isKey
                ? { type: 'item', label: '주요 오브젝트 해제', onSelect: () => { alignActions?.setKeyObject(null); } }
                : {
                  type: 'item',
                  label: '주요 오브젝트로 지정',
                  onSelect: () => {
                    if (unitId) {
                      alignActions?.setKeyObject(unitId);
                      alignActions?.setReference('key-object');
                    }
                  },
                },
            );
          }
        }

        if (lockupState) {
          menuItems.push(
            { type: 'separator' },
            { type: 'item', label: '묶음 풀기', onSelect: handleDisbandLockup },
          );
        } else if (canCreateLockup) {
          menuItems.push(
            { type: 'separator' },
            { type: 'item', label: '묶음 만들기', onSelect: handleCreateLockup },
          );
        }
      }

      if (contentType === 'text-frame') {
        const threadManager = editManager.current;
        const threadPara = target ? resolveTextFrameFromLayout(target) : null;
        const threadState = threadManager && threadPara ? threadManager.getThreadState(threadPara) : null;
        const threadItems: ContextMenuItemDescriptor[] = [];
        if (selected.length >= 2) {
          threadItems.push({ type: 'item', label: '선택 순서대로 연결', onSelect: handleThreadLinkSelected });
        }
        if (threadState && threadState.totalFrames > 1) {
          threadItems.push({ type: 'item', label: '연결 해제', onSelect: handleThreadUnlink });
        }
        if (threadState && threadState.index < threadState.totalFrames - 1) {
          threadItems.push({ type: 'item', label: '이후 분할', onSelect: handleThreadSplit });
        }
        if (threadState?.prevId) {
          threadItems.push({ type: 'item', label: '이전 프레임으로', onSelect: () => handleThreadNavigate('prev') });
        }
        if (threadState?.nextId) {
          threadItems.push({ type: 'item', label: '다음 프레임으로', onSelect: () => handleThreadNavigate('next') });
        }
        if (threadItems.length > 0) {
          menuItems.push(
            { type: 'separator' },
            { type: 'submenu', label: '스레드', items: threadItems }
          );
        }
      }

      if (td) {
        const tableEditItems: ContextMenuItemDescriptor[] = [
          { type: 'item', label: '위쪽에 행 삽입', shortcut: ['Ctrl', 'Alt', '↑'], onSelect: () => handleTableInsert('insertRowAbove') },
          { type: 'item', label: '아래쪽에 행 삽입', shortcut: ['Ctrl', 'Alt', '↓'], onSelect: () => handleTableInsert('insertRowBelow') },
          { type: 'item', label: '왼쪽에 열 삽입', shortcut: ['Ctrl', 'Alt', '←'], onSelect: () => handleTableInsert('insertColLeft') },
          { type: 'item', label: '오른쪽에 열 삽입', shortcut: ['Ctrl', 'Alt', '→'], onSelect: () => handleTableInsert('insertColRight') },
          { type: 'separator' },
          { type: 'item', label: '행 삭제', destructive: true, onSelect: () => handleTableDeleteRequest('row') },
          { type: 'item', label: '열 삭제', destructive: true, onSelect: () => handleTableDeleteRequest('col') },
        ];
        if (canMerge) {
          tableEditItems.push(
            { type: 'separator' },
            { type: 'item', label: '셀 병합', shortcut: ['M'], onSelect: handleMerge },
          );
        }
        if (canUnmerge) {
          tableEditItems.push(
            { type: 'separator' },
            { type: 'item', label: '셀 분할', onSelect: handleUnmerge },
          );
        }
        if (canEqualize) {
          tableEditItems.push(
            { type: 'separator' },
            { type: 'item', label: '열 너비 균등분할', shortcut: ['W'], onSelect: handleEqualizeColWidth },
            { type: 'item', label: '행 높이 균등분할', shortcut: ['H'], onSelect: handleEqualizeRowHeight },
          );
        }
        menuItems.push(
          { type: 'separator' },
          {
            type: 'submenu',
            label: '표 편집',
            items: tableEditItems,
          },
        );
      }

      if (td) {
        menuItems.push(
          { type: 'separator' },
          { type: 'item', label: '셀 속성', onSelect: handleOpenTdStyleDialog },
        );
      }

      menuItems.push(
        { type: 'separator' },
        { type: 'item', label: '요소 → 패턴 저장', onSelect: handleSaveElementPattern },
      );
      if (contentType === 'text-frame') {
        menuItems.push(
          { type: 'item', label: '스타일 → 패턴 저장', onSelect: handleSaveStylePattern },
        );
      }
      menuItems.push({ type: 'separator' });
      if (contentType === 'text-frame') {
        if (singleSelection) {
          menuItems.push({ type: 'item', label: '단 설정', onSelect: handleOpenColumnSettingDialog });
        }
        menuItems.push({ type: 'item', label: '텍스트 속성', onSelect: handleOpenTextStyleDialog });
      }
      if (contentType === 'image') {
        menuItems.push({ type: 'item', label: '이미지 속성', onSelect: handleOpenImageStyleDialog });
        menuItems.push({ type: 'separator' });
      }
      menuItems.push({
        type: 'item',
        label: '프레임 속성',
        disabled: lockupState !== null || hasLockupMember,
        onSelect: handleOpenFrameStyleDialog,
      });
      if (isMasterEditing && !td) {
        const currentLayer: 'underlay' | 'overlay' | null = selected.length > 0
          ? (selected.every((b) => b.masterLayer === selected[0]!.masterLayer) ? selected[0]!.masterLayer : null)
          : target.masterLayer;
        menuItems.push({
          type: 'submenu',
          label: '마스터 레이어',
          disabled: lockupState !== null || hasLockupMember,
          items: [
            {
              type: 'radio',
              label: '바탕 (일반 프레임 뒤)',
              checked: currentLayer === 'underlay',
              onSelect: () => { applyMasterLayer('underlay'); },
            },
            {
              type: 'radio',
              label: '전면 (일반 프레임 위)',
              checked: currentLayer === 'overlay',
              onSelect: () => { applyMasterLayer('overlay'); },
            },
          ],
        });
        const currentAllow = selected.length > 0
          ? (selected.every((b) => b.allowMasterOverride === selected[0]!.allowMasterOverride) ? selected[0]!.allowMasterOverride : null)
          : target.allowMasterOverride;
        menuItems.push({
          type: 'radio',
          label: '일반 페이지에서 잠금 해제 허용',
          checked: currentAllow !== false,
          disabled: lockupState !== null || hasLockupMember || target.primaryFlow !== undefined,
          onSelect: () => { applyAllowMasterOverride(currentAllow === false); },
        });
        if (singleSelection && (contentType === 'text-frame' || contentType === 'image')) {
          if (contentType === 'text-frame') {
            menuItems.push({
              type: 'radio',
              label: '기본 텍스트 프레임으로 지정',
              checked: target.primaryFlow === 'text',
              disabled: lockupState !== null || hasLockupMember,
              onSelect: () => { applyPrimaryFlow(target.primaryFlow === 'text' ? undefined : 'text'); },
            });
          } else {
            menuItems.push({
              type: 'radio',
              label: '기본 이미지 프레임으로 지정',
              checked: target.primaryFlow === 'image',
              disabled: lockupState !== null || hasLockupMember,
              onSelect: () => { applyPrimaryFlow(target.primaryFlow === 'image' ? undefined : 'image'); },
            });
          }
        }
      }
      if (!isMasterEditing && !td && singleSelection && target.data.masterOriginId) {
        const pageEl = target.closest('x-layout-page') as HTMLElement | null;
        const pageId = pageEl?.id;
        if (pageId && (onDetachMasterFrame || onReapplyMasterLayout)) {
          menuItems.push({ type: 'separator' });
          if (onDetachMasterFrame) {
            menuItems.push({
              type: 'item',
              label: '부모 마스터에서 분리',
              onSelect: () => {
                if (target.id) onDetachMasterFrame(pageId, target.id);
                setOpen(false);
              },
            });
          }
          if (onReapplyMasterLayout) {
            menuItems.push({
              type: 'item',
              label: '내용 유지한 채 마스터 레이아웃 재적용',
              onSelect: () => {
                onReapplyMasterLayout(pageId);
                setOpen(false);
              },
            });
          }
        }
      }
      menuItems.push({ type: 'separator' });
      menuItems.push({ type: 'item', label: '삭제', destructive: true, shortcut: ['Del'], onSelect: handleDelete });

      if (singleSelection) {
        menuItems.push(
          { type: 'separator' },
          { type: 'label', label: `위치: ${target.absLeft.toFixed(1)}㎜ x ${target.absTop.toFixed(1)}㎜` },
          { type: 'label', label: `크기: ${target.absWidth.toFixed(1)}㎜ x ${target.absHeight.toFixed(1)}㎜` },
        );
      }
    }

    const footnoteId = footnoteIdRef.current;
    if (footnoteId !== null) {
      menuItems.unshift(
        {
          type: 'item',
          label: '본문으로 이동',
          onSelect: () => {
            editManager.current?.focusNoteReferenceInBody(footnoteId);
            setOpen(false);
          },
        },
        { type: 'separator' },
      );
    }

    const crossReferenceId = crossReferenceIdRef.current;
    if (crossReferenceId !== null) {
      menuItems.unshift(
        {
          type: 'item',
          label: '본문으로 이동',
          onSelect: () => {
            editManager.current?.focusCrossReferenceTarget(crossReferenceId);
            setOpen(false);
          },
        },
        { type: 'separator' },
      );
    }

    return menuItems;
  }, [applyRole, applyPosition, applyExpandPush, applyMasterLayer, applyAllowMasterOverride, applyPrimaryFlow, isMasterEditing, onOverrideMasterFrame, onOverrideAllMasterFrames, onDetachMasterFrame, onReapplyMasterLayout, pageOverridableMap, pageOverriddenMap, handleDelete, handleZIndexOrder, handleCreateLockup, handleDisbandLockup, handleMerge, handleUnmerge, handleEqualizeColWidth, handleEqualizeRowHeight, handleTableInsert, handleTableDeleteRequest, handleSaveElementPattern, handleSaveStylePattern, handleOpenTextStyleDialog, handleOpenColumnSettingDialog, handleOpenFrameStyleDialog, handleOpenImageStyleDialog, handleOpenTdStyleDialog, handleThreadUnlink, handleThreadSplit, handleThreadLinkSelected, handleThreadNavigate, canMerge, canUnmerge, canEqualize, contentType, singleSelection, open, selectedLayoutsRef, editManager]);

  return {
    open,
    anchorRect,
    items,
    onClose: close,
    patternDialog,
    closePatternDialog,
    submitElementPattern,
    submitStylePattern,
    tableDeleteConfirm,
    onTableDeleteConfirm: handleTableDeleteConfirm,
    onTableDeleteCancel: () => setTableDeleteConfirm(null),
    textStyleDialogOpen,
    onTextStyleDialogOpenChange: setTextStyleDialogOpen,
    columnSettingDialogOpen,
    onColumnSettingDialogOpenChange: setColumnSettingDialogOpen,
    frameStyleDialogOpen,
    onFrameStyleDialogOpenChange: setFrameStyleDialogOpen,
    imageStyleDialogOpen,
    onImageStyleDialogOpenChange: setImageStyleDialogOpen,
    tdStyleDialogOpen,
    onTdStyleDialogOpenChange: setTdStyleDialogOpen,
    dialogSnapshot,
  };
};