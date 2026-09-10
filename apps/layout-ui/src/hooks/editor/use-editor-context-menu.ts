import * as React from 'react';
import type { BoxPosition, BoxRole, BoxData, DocumentData, LayoutElement } from 'layout-element/react';
import { LayoutBoxElement } from 'layout-element/react';
import { LayoutParagraphElement } from 'layout-element/react';
import { LayoutTableCellElement } from 'layout-element';
import { LayoutTableElement } from 'layout-element';
import type { TextStyle, ParagraphStyle } from 'layout-element/react';
import type { EditManager, EditManagerEvent } from 'layout-element/react';
import type { TableKeyboardController } from 'layout-element';
import type { ContextMenuItemDescriptor } from '@/components/editor/context-menu';
import type { ColumnSetting } from '@/components/editor/column-setting';
import {
  NONE_ROLE_OPTION,
  type LayoutEditorRole,
} from '@/components/editor/box-role';
import { buildRoleMenuItems, getBaseRoleOptions } from '@/hooks/editor/build-role-menu-items';
import { resolveParagraphFromLayout, resolveParagraphsFromLayouts } from '@/components/editor/column-setting';
import {
  recomputeSelectionTextStyle,
  recomputeSelectionParagraphStyle,
  recomputeSelectionColumnSetting,
  computeSelectionBoxStyle,
  computeSelectionImageStyle,
  computeSelectionTdStyle,
  resolveTdsFromLayouts,
  buildSelectionKey,
} from '@/components/editor/layout-editor-utils';
import type { PartialBoxStyle } from '@/components/editor/popover/box-style-dialog';
import type { PartialImageStyle } from '@/components/editor/popover/image-style-dialog';
import type { PartialTdStyle } from '@/components/editor/popover/td-style-dialog';
import { fetchApi } from '@/lib/api';
import type { PagePatternResponse } from '@paper-gen/dto';
import { stripIdsDeep, normalizePatternBoxData } from '@/lib/pattern-data';
import { BOX_POSITION_OPTIONS } from '@/components/editor/box-position';
import type { ZIndexOrder } from '@/components/editor/toolbar/shared';

type EditorContextMenuTarget = LayoutBoxElement | null;

/**
 * 우클릭 시점에 캡처한 다이얼로그 초기값 스냅샷.
 *
 * 다이얼로그(Text/Column/Box/Image/Td)에 전달하는 prop은 툴바의 상시 동기화
 * 값(`selectionTextStyle` 등)과 무관하게, 우클릭 이벤트 발생 시점의 선택
 * 대상에서 추출한 값이다. 메뉴를 연 뒤 캔버스가 변해도 다이얼로그 초기값은
 * 우클릭 시점 기준으로 유지된다.
 */
type ContextMenuDialogSnapshot = {
  textStyle: Partial<TextStyle> | undefined;
  paragraphStyle: Partial<ParagraphStyle> | undefined;
  columnSetting: ColumnSetting | undefined;
  editableWidth: number | undefined;
  boxStyle: PartialBoxStyle | undefined;
  imageStyle: PartialImageStyle | undefined;
  tdStyle: PartialTdStyle | undefined;
  selectedTds: readonly LayoutTableCellElement[];
  /** 우클릭 시점 선택 대상 key. 다이얼로그 로컬 상태 동기화 트리거로 사용. */
  selectionKey: string;
  /** 우클릭 시점 단락 contentType 박스 개수. 1이면 "선택안함" 옵션을 숨긴다. */
  paragraphBoxCount: number;
  /** 우클릭 시점 선택된 박스 개수 (BoxStyleDialog "선택안함" 옵션 판정). */
  boxCount: number;
  /** 우클릭 시점 이미지 contentType 박스 개수 (ImageStyleDialog 옵션 판정). */
  imageBoxCount: number;
  /** 우클릭 시점 대상 박스의 content 타입 (BoxStyleDialog 표시 전환). */
  boxContentType: 'image' | 'paragraph' | 'table' | null;
};

const EMPTY_SNAPSHOT: ContextMenuDialogSnapshot = {
  textStyle: undefined,
  paragraphStyle: undefined,
  columnSetting: undefined,
  editableWidth: undefined,
  boxStyle: undefined,
  imageStyle: undefined,
  tdStyle: undefined,
  selectedTds: [],
  selectionKey: '',
  paragraphBoxCount: 0,
  boxCount: 0,
  imageBoxCount: 0,
  boxContentType: null,
};

export type PatternDialogState = {
  open: boolean;
  type: 'element' | 'style';
  textStyle: Partial<TextStyle>;
  paragraphStyle: Partial<ParagraphStyle>;
  boxData: BoxData | null;
  position: BoxPosition | null;
  documentData: DocumentData | null;
};

export type UseEditorContextMenuOptions = {
  editManager: React.RefObject<EditManager | null>;
  rootRef: React.RefObject<HTMLElement | null>;
  selectedLayoutsRef: React.RefObject<readonly LayoutElement[]>;
  syncDocumentDataFromElement: () => void;
  /** undo 스택에 현재 상태 push. 위치모드/영역맞춤/표편집 변경 후 호출된다. */
  pushSnapshot: () => void;
  recomputeSelectionBoxStyle: (layouts: readonly LayoutElement[]) => void;
  role: LayoutEditorRole;
  isReady: boolean;
  onDeleteRequest: () => void;
  /** 컨텍스트 메뉴에서 z-index 순서 변경 시 호출. */
  onZIndexOrderChange: (order: ZIndexOrder) => void;
  mediaUid: string | undefined;
  documentData: DocumentData;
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
  /** 박스 스타일 다이얼로그 열림 상태. */
  boxStyleDialogOpen: boolean;
  /** 박스 스타일 다이얼로그 열림 상태 변경. */
  onBoxStyleDialogOpenChange: (open: boolean) => void;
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
 * - lock된 박스, 빈 공간, document 우클릭은 무시한다.
 * - 역할/position 변경 시 멀티 선택이면 모든 선택된 박스에 적용한다.
 * - '선택 안함' 역할 옵션, 위치 모드, 순서이동, 표 편집(셀 병합/분할/균등분할), 삭제, 단일 선택 시 위치/크기 정보를 표시한다.
 * - 표 편집 항목 중 병합/분할/균등분할은 발동 조건(canMerge/canUnmerge/canEqualize)을 만족할 때만 표시된다.
 * - 삽입 후 메뉴는 `useInsertContextMenu` 훅이 담당한다.
 */
export const useEditorContextMenu = ({
  editManager,
  rootRef,
  selectedLayoutsRef,
  syncDocumentDataFromElement,
  pushSnapshot,
  recomputeSelectionBoxStyle,
  role,
  isReady,
  onDeleteRequest,
  onZIndexOrderChange,
  mediaUid,
  documentData,
  canMerge,
  canUnmerge,
  canEqualize,
  onMerge,
  onUnmerge,
  onEqualizeColWidth,
  onEqualizeRowHeight,
}: UseEditorContextMenuOptions): UseEditorContextMenuResult => {
  const enabled = role === 'layout' || role === 'template' || role === 'header';
  const [open, setOpen] = React.useState(false);
  const [anchorRect, setAnchorRect] = React.useState<DOMRect | null>(null);
  const targetRef = React.useRef<EditorContextMenuTarget>(null);
  const [contentType, setContentType] = React.useState<'box' | 'paragraph' | 'image' | 'table'>('box');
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
   * @returns 다이얼로그 5종(Text/Column/Box/Image/Td) 초기값 스냅샷
   */
  const captureDialogSnapshot = (layouts: readonly LayoutElement[]): ContextMenuDialogSnapshot => {
    const paragraphLayouts = resolveParagraphsFromLayouts(layouts);
    const tds = resolveTdsFromLayouts(layouts);
    const columnExtract = paragraphLayouts.length > 0
      ? recomputeSelectionColumnSetting(paragraphLayouts)
      : undefined;
    const boxLayouts = layouts.filter(
      (l): l is LayoutBoxElement => l instanceof LayoutBoxElement,
    );
    return {
      textStyle: paragraphLayouts.length > 0 ? recomputeSelectionTextStyle(paragraphLayouts) : undefined,
      paragraphStyle: paragraphLayouts.length > 0 ? recomputeSelectionParagraphStyle(paragraphLayouts) : undefined,
      columnSetting: columnExtract?.setting,
      editableWidth: columnExtract?.editableWidth,
      boxStyle: computeSelectionBoxStyle(boxLayouts),
      imageStyle: computeSelectionImageStyle(layouts),
      tdStyle: computeSelectionTdStyle(tds),
      selectedTds: tds,
      selectionKey: buildSelectionKey(layouts),
      paragraphBoxCount: layouts.filter((l) => l instanceof LayoutBoxElement && l.contentType === 'paragraph').length,
      boxCount: boxLayouts.length,
      imageBoxCount: layouts.filter((l) => l instanceof LayoutBoxElement && l.contentType === 'image').length,
      boxContentType: boxLayouts.length === 1 ? boxLayouts[0]!.contentType : null,
    };
  };

  // ── EditManager contextMenu 이벤트 구독 ──────────────────────────
  // lock된 박스는 무시하고, 빈 공간/document 우클릭도 무시한다.
  React.useEffect(() => {
    if (!enabled) return;
    const manager = editManager.current;
    if (!manager) return;
    const handleContextMenu = (event: EditManagerEvent): void => {
      const detail = event.contextMenuDetail;
      if (!detail) return;
      const target = detail.element;
      if (!target) return;
      if (target instanceof LayoutTableCellElement) {
        const innerBox = target.items[0];
        if (!innerBox) return;
        if (innerBox.lock) return;
        const tableEl = target.closest('x-layout-table') as LayoutTableElement | null;
        const kc = tableEl?.keyboardController;
        if (kc && !kc.getSelectedCells().some((c) => c === target)) {
          kc.selectCell(target);
        }
        targetRef.current = innerBox;
        const ct = innerBox.contentType;
        setAnchorRect(new DOMRect(detail.mouseX, detail.mouseY, 0, 0));
        setContentType(ct === null ? 'box' : ct);
        setSingleSelection(detail.selectedLayouts.length === 1);
        setDialogSnapshot(captureDialogSnapshot(detail.selectedLayouts));
        setOpen(true);
        return;
      }
      if (!(target instanceof LayoutBoxElement)) return;
      if (target.lock) return;
      const ct = target.contentType;
      if (ct !== 'image' && ct !== 'paragraph' && ct !== 'table' && ct !== null) return;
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
      setContentType(ct === null ? 'box' : ct);
      setSingleSelection(detail.selectedLayouts.length === 1);
      setDialogSnapshot(captureDialogSnapshot(detail.selectedLayouts));
      setOpen(true);
    };
    manager.addEventListener('contextMenu', handleContextMenu);
    return () => {
      manager.removeEventListener('contextMenu', handleContextMenu);
    };
  }, [editManager, enabled]);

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
    setOpen(false);
    setAnchorRect(null);
    setSingleSelection(false);
  }, []);

  const applyRole = React.useCallback((boxRole: BoxRole): void => {
    const target = targetRef.current;
    targetRef.current = null;
    setOpen(false);
    setAnchorRect(null);
    if (!target) return;
    const targets = selectedLayoutsRef.current.length > 0 ? selectedLayoutsRef.current : [target];
    for (const t of targets) {
      if (t instanceof LayoutBoxElement) t.role = boxRole;
    }
    syncDocumentDataFromElement();
    recomputeSelectionBoxStyle(targets);
  }, [selectedLayoutsRef, syncDocumentDataFromElement, recomputeSelectionBoxStyle]);

  const applyPosition = React.useCallback((position: BoxPosition): void => {
    const target = targetRef.current;
    if (!target) { close(); return; }
    const targets = selectedLayoutsRef.current.length > 0 ? selectedLayoutsRef.current : [target];
    for (const t of targets) {
      if (!(t instanceof LayoutBoxElement)) continue;
      if (t.position !== position) t.convertPosition(position);
    }
    syncDocumentDataFromElement();
    pushSnapshot();
    recomputeSelectionBoxStyle(targets);
    close();
  }, [selectedLayoutsRef, syncDocumentDataFromElement, pushSnapshot, recomputeSelectionBoxStyle, close]);

  /**
   * 선택된 박스들을 부모 영역 기준으로 확장하거나 밀어 붙인다.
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
   * // 선택된 모든 박스를 좌우로 최대 확장
   * applyExpandPush('expandHorizontal');
   */
  const applyExpandPush = React.useCallback((mode: 'expandHorizontal' | 'expandVertical' | 'expandArea' | 'pushLeft' | 'pushRight' | 'pushTop' | 'pushBottom'): void => {
    const target = targetRef.current;
    if (!target) { close(); return; }
    const targets = selectedLayoutsRef.current.length > 0 ? selectedLayoutsRef.current : [target];
    for (const t of targets) {
      if (!(t instanceof LayoutBoxElement)) continue;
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
    syncDocumentDataFromElement();
    pushSnapshot();
    recomputeSelectionBoxStyle(targets);
    close();
  }, [selectedLayoutsRef, syncDocumentDataFromElement, pushSnapshot, recomputeSelectionBoxStyle, close]);

  const handleDelete = React.useCallback((): void => {
    close();
    onDeleteRequest();
  }, [close, onDeleteRequest]);

  const handleZIndexOrder = React.useCallback((order: ZIndexOrder): void => {
    close();
    onZIndexOrderChange(order);
  }, [close, onZIndexOrderChange]);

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
    syncDocumentDataFromElement();
    pushSnapshot();
  }, [close, findTableKeyboardController, syncDocumentDataFromElement, pushSnapshot]);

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
    syncDocumentDataFromElement();
    pushSnapshot();
  }, [tableDeleteConfirm, findTableKeyboardController, syncDocumentDataFromElement, pushSnapshot]);

  const [patternDialog, setPatternDialog] = React.useState<PatternDialogState>({
    open: false,
    type: 'element',
    textStyle: {},
    paragraphStyle: {},
    boxData: null,
    position: null,
    documentData: null,
  });
  const patternTargetRef = React.useRef<EditorContextMenuTarget>(null);

  const [textStyleDialogOpen, setTextStyleDialogOpen] = React.useState(false);
  const [columnSettingDialogOpen, setColumnSettingDialogOpen] = React.useState(false);
  const [boxStyleDialogOpen, setBoxStyleDialogOpen] = React.useState(false);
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

  const handleOpenBoxStyleDialog = React.useCallback((): void => {
    close();
    setBoxStyleDialogOpen(true);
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
    const boxData = target.data;
    const normalizedBoxData = normalizePatternBoxData(boxData);
    setPatternDialog({
      open: true,
      type: 'element',
      textStyle: {},
      paragraphStyle: {},
      boxData: normalizedBoxData,
      position: target.position,
      documentData,
    });
  }, [close, documentData]);

  const handleSaveStylePattern = React.useCallback((): void => {
    const target = targetRef.current;
    close();
    if (!target) return;
    const paragraph = resolveParagraphFromLayout(target);
    if (!paragraph) return;
    patternTargetRef.current = target;
    const mergedTextStyle: Partial<TextStyle> = {
      ...(paragraph.inheritStyle ?? {}),
      ...Object.fromEntries(
        Object.entries(paragraph.textStyle).filter(([, v]) => v !== undefined),
      ),
    };
    const mergedParagraphStyle: Partial<ParagraphStyle> = {
      ...(paragraph.inheritStyle ?? {}),
      ...Object.fromEntries(
        Object.entries(paragraph.paragraphStyle).filter(([, v]) => v !== undefined),
      ),
    };
    setPatternDialog({
      open: true,
      type: 'style',
      textStyle: mergedTextStyle,
      paragraphStyle: mergedParagraphStyle,
      boxData: null,
      position: null,
      documentData: null,
    });
  }, [close]);

  const submitElementPattern = React.useCallback(async (title: string, description: string): Promise<void> => {
    const target = patternTargetRef.current;
    if (!target || !mediaUid) return;
    const position = target.position;
    const documentData = normalizePatternBoxData(target.data);
    await fetchApi<PagePatternResponse>('/editor/page-pattern', {
      method: 'POST',
      body: JSON.stringify({
        mediaUid,
        type: 'ELEMENT',
        title,
        ...(description ? { description } : {}),
        position,
        documentData,
      }),
    });
    closePatternDialog();
  }, [mediaUid, closePatternDialog]);

  const submitStylePattern = React.useCallback(async (title: string, description: string): Promise<void> => {
    if (!mediaUid) return;
    const { textStyle, paragraphStyle } = patternDialog;
    const documentData = { textStyle, paragraphStyle };
    await fetchApi<PagePatternResponse>('/editor/page-pattern', {
      method: 'POST',
      body: JSON.stringify({
        mediaUid,
        type: 'TEXTSTYLE',
        title,
        ...(description ? { description } : {}),
        documentData,
      }),
    });
    closePatternDialog();
  }, [mediaUid, patternDialog, closePatternDialog]);

  // ── 메뉴 항목 memo ───────────────────────────────────────────────
  // 우클릭 메뉴: 역할(선택 안함 포함) + 위치 모드 + 삭제 + 단일 선택 시 정보 표시.
  // 멀티 선택이면 모든 박스의 역할/position이 같을 때만 체크 표시한다.
  const items = React.useMemo<ContextMenuItemDescriptor[]>(() => {
    if (!open) return [];
    const baseOptions = getBaseRoleOptions(contentType);
    // 우클릭 메뉴에만 '선택 안함' 옵션을 맨 앞에 추가
    const options = [NONE_ROLE_OPTION, ...baseOptions];
    const target = targetRef.current;
    const selected = selectedLayoutsRef.current.filter(
      (l): l is LayoutBoxElement => l instanceof LayoutBoxElement,
    );
    const currentRole = target
      ? (selected.length > 0
        ? (selected.every((b) => b.role === selected[0]!.role) ? selected[0]!.role : 'none')
        : target.role)
      : 'none';
    const menuItems: ContextMenuItemDescriptor[] = buildRoleMenuItems(contentType, options, currentRole, applyRole);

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
      if (contentType === 'paragraph') {
        menuItems.push(
          { type: 'item', label: '스타일 → 패턴 저장', onSelect: handleSaveStylePattern },
        );
      }
      menuItems.push({ type: 'separator' });
      if (contentType === 'paragraph') {
        if (singleSelection) {
          menuItems.push({ type: 'item', label: '단 설정', onSelect: handleOpenColumnSettingDialog });
        }
        menuItems.push({ type: 'item', label: '텍스트 속성', onSelect: handleOpenTextStyleDialog });
        menuItems.push({ type: 'separator' });
      }
      if (contentType === 'image') {
        menuItems.push({ type: 'item', label: '이미지 속성', onSelect: handleOpenImageStyleDialog });
        menuItems.push({ type: 'separator' });
      }
      menuItems.push({ type: 'item', label: '박스 속성', onSelect: handleOpenBoxStyleDialog });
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

    return menuItems;
  }, [applyRole, applyPosition, applyExpandPush, handleDelete, handleZIndexOrder, handleMerge, handleUnmerge, handleEqualizeColWidth, handleEqualizeRowHeight, handleTableInsert, handleTableDeleteRequest, handleSaveElementPattern, handleSaveStylePattern, handleOpenTextStyleDialog, handleOpenColumnSettingDialog, handleOpenBoxStyleDialog, handleOpenImageStyleDialog, handleOpenTdStyleDialog, canMerge, canUnmerge, canEqualize, contentType, singleSelection, open, selectedLayoutsRef]);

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
    boxStyleDialogOpen,
    onBoxStyleDialogOpenChange: setBoxStyleDialogOpen,
    imageStyleDialogOpen,
    onImageStyleDialogOpenChange: setImageStyleDialogOpen,
    tdStyleDialogOpen,
    onTdStyleDialogOpenChange: setTdStyleDialogOpen,
    dialogSnapshot,
  };
};