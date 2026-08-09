import * as React from 'react';
import type { BoxPosition, BoxRole, BoxData, DocumentData, LayoutElement } from 'layout-element/react';
import { LayoutBoxElement } from 'layout-element/react';
import { LayoutParagraphElement } from 'layout-element/react';
import { LayoutTableCellElement } from 'layout-element';
import type { TextStyle, ParagraphStyle } from 'layout-element/react';
import type { EditManager, EditManagerEvent } from 'layout-element/react';
import type { ContextMenuItemDescriptor } from '@/components/editor/context-menu';
import {
  NONE_ROLE_OPTION,
  type LayoutEditorRole,
} from '@/components/editor/box-role';
import { buildRoleMenuItems, getBaseRoleOptions } from '@/hooks/editor/build-role-menu-items';
import { resolveParagraphFromLayout } from '@/components/editor/column-setting';
import { fetchApi } from '@/lib/api';
import type { PagePatternResponse } from '@paper-gen/dto';
import { stripIdsDeep, normalizePatternBoxData } from '@/lib/pattern-data';
import { BOX_POSITION_OPTIONS } from '@/components/editor/box-position';

type EditorContextMenuTarget = LayoutBoxElement | null;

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
  recomputeSelectionBoxStyle: (layouts: readonly LayoutElement[]) => void;
  role: LayoutEditorRole;
  isReady: boolean;
  onDeleteRequest: () => void;
  mediaUid: string | undefined;
  documentData: DocumentData;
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
};

/**
 * LayoutEditor의 우클릭 컨텍스트 메뉴를 관리하는 훅.
 *
 * - EditManager `contextMenu` 이벤트를 구독하여 우클릭 시 메뉴를 연다.
 * - 브라우저 기본 contextmenu를 차단한다.
 * - lock된 박스, 빈 공간, document 우클릭은 무시한다.
 * - 역할/position 변경 시 멀티 선택이면 모든 선택된 박스에 적용한다.
 * - '선택 안함' 역할 옵션, 위치 모드, 삭제, 단일 선택 시 위치/크기 정보를 표시한다.
 * - 삽입 후 메뉴는 `useInsertContextMenu` 훅이 담당한다.
 */
export const useEditorContextMenu = ({
  editManager,
  rootRef,
  selectedLayoutsRef,
  syncDocumentDataFromElement,
  recomputeSelectionBoxStyle,
  role,
  isReady,
  onDeleteRequest,
  mediaUid,
  documentData,
}: UseEditorContextMenuOptions): UseEditorContextMenuResult => {
  const enabled = role === 'layout' || role === 'template';
  const [open, setOpen] = React.useState(false);
  const [anchorRect, setAnchorRect] = React.useState<DOMRect | null>(null);
  const targetRef = React.useRef<EditorContextMenuTarget>(null);
  const [contentType, setContentType] = React.useState<'box' | 'paragraph' | 'image' | 'table'>('box');
  const [singleSelection, setSingleSelection] = React.useState(false);
  const [tableDeleteConfirm, setTableDeleteConfirm] = React.useState<{ type: 'row' | 'col'; td: HTMLElement } | null>(null);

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
        const tableEl = target.closest('x-layout-table') as unknown as { keyboardController?: { selectCell: (td: LayoutTableCellElement) => void } } | null;
        tableEl?.keyboardController?.selectCell(target);
        targetRef.current = innerBox;
        const ct = innerBox.contentType;
        setAnchorRect(new DOMRect(detail.mouseX, detail.mouseY, 0, 0));
        setContentType(ct === null ? 'box' : ct);
        setSingleSelection(detail.selectedLayouts.length === 1);
        setOpen(true);
        return;
      }
      if (!(target instanceof LayoutBoxElement)) return;
      if (target.lock) return;
      const ct = target.contentType;
      if (ct !== 'image' && ct !== 'paragraph' && ct !== 'table' && ct !== null) return;
      const td = target.closest('x-layout-td');
      if (td && td instanceof LayoutTableCellElement) {
        const tableEl = td.closest('x-layout-table') as unknown as { keyboardController?: { selectCell: (tdEl: LayoutTableCellElement) => void } } | null;
        tableEl?.keyboardController?.selectCell(td);
      }
      targetRef.current = target;
      setAnchorRect(new DOMRect(detail.mouseX, detail.mouseY, 0, 0));
      setContentType(ct === null ? 'box' : ct);
      setSingleSelection(detail.selectedLayouts.length === 1);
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
    recomputeSelectionBoxStyle(targets);
    close();
  }, [selectedLayoutsRef, syncDocumentDataFromElement, recomputeSelectionBoxStyle, close]);

  const handleDelete = React.useCallback((): void => {
    close();
    onDeleteRequest();
  }, [close, onDeleteRequest]);

  const findTableKeyboardController = React.useCallback((td: HTMLElement): {
    insertRowAbove: () => void;
    insertRowBelow: () => void;
    insertColLeft: () => void;
    insertColRight: () => void;
    deleteRow: () => void;
    deleteCol: () => void;
  } | null => {
    let el: Element | null = td;
    while (el) {
      if (el instanceof HTMLElement && el.localName === 'x-layout-table') {
        const kc = (el as unknown as {
          keyboardController?: {
            insertRowAbove: () => void;
            insertRowBelow: () => void;
            insertColLeft: () => void;
            insertColRight: () => void;
            deleteRow: () => void;
            deleteCol: () => void;
          }
        }).keyboardController;
        if (kc) return kc;
        return null;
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
  }, [close, findTableKeyboardController, syncDocumentDataFromElement]);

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
  }, [tableDeleteConfirm, findTableKeyboardController, syncDocumentDataFromElement]);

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

      const td = target.closest('x-layout-td');
      if (td) {
        menuItems.push(
          { type: 'separator' },
          {
            type: 'submenu',
            label: '표 편집',
            items: [
              { type: 'item', label: '위쪽에 행 삽입', onSelect: () => handleTableInsert('insertRowAbove') },
              { type: 'item', label: '아래쪽에 행 삽입', onSelect: () => handleTableInsert('insertRowBelow') },
              { type: 'item', label: '왼쪽에 열 삽입', onSelect: () => handleTableInsert('insertColLeft') },
              { type: 'item', label: '오른쪽에 열 삽입', onSelect: () => handleTableInsert('insertColRight') },
              { type: 'separator' },
              { type: 'item', label: '행 삭제', destructive: true, onSelect: () => handleTableDeleteRequest('row') },
              { type: 'item', label: '열 삭제', destructive: true, onSelect: () => handleTableDeleteRequest('col') },
            ],
          },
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
      menuItems.push({ type: 'item', label: '삭제', destructive: true, onSelect: handleDelete });

      if (singleSelection) {
        menuItems.push(
          { type: 'separator' },
          { type: 'label', label: `위치: ${target.absLeft.toFixed(1)}㎜ x ${target.absTop.toFixed(1)}㎜` },
          { type: 'label', label: `크기: ${target.absWidth.toFixed(1)}㎜ x ${target.absHeight.toFixed(1)}㎜` },
        );
      }
    }

    return menuItems;
  }, [applyRole, applyPosition, handleDelete, handleTableInsert, handleTableDeleteRequest, handleSaveElementPattern, handleSaveStylePattern, contentType, singleSelection, open, selectedLayoutsRef]);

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
  };
};