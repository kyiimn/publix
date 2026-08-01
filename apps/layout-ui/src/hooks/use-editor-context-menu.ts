import * as React from 'react';
import type { BoxPosition, BoxRole } from 'layout-element/react';
import { LayoutBoxElement } from 'layout-element/react';
import type { EditManager, EditManagerEvent } from 'layout-element/react';
import type { ContextMenuItemDescriptor } from '@/components/editor/context-menu';
import {
  EMPTY_BOX_ROLE_OPTIONS,
  IMAGE_ROLE_OPTIONS,
  NONE_ROLE_OPTION,
  PARAGRAPH_ROLE_OPTIONS,
  ROLE_MENU_LABEL_BY_CONTENT_TYPE,
  type LayoutEditorRole,
  type RoleOption,
} from '@/components/editor/box-role';

type EditorContextMenuTarget = LayoutBoxElement | null;

export type UseEditorContextMenuOptions = {
  editManager: React.RefObject<EditManager>;
  rootRef: React.RefObject<HTMLElement | null>;
  selectedLayoutsRef: React.RefObject<readonly LayoutBoxElement[]>;
  syncDocumentDataFromElement: () => void;
  recomputeSelectionBoxStyle: (layouts: readonly LayoutBoxElement[]) => void;
  role: LayoutEditorRole;
  isReady: boolean;
  onDeleteRequest: () => void;
};

export type UseEditorContextMenuResult = {
  open: boolean;
  anchorRect: DOMRect | null;
  items: ContextMenuItemDescriptor[];
  onClose: () => void;
  openForInsertedElement: (element: LayoutBoxElement) => void;
};

/**
 * LayoutEditor의 우클릭 컨텍스트 메뉴와 삽입 후 자동 역할 선택 메뉴를 관리하는 훅.
 *
 * - EditManager `contextMenu` 이벤트를 구독하여 우클릭 시 메뉴를 연다.
 * - 브라우저 기본 contextmenu를 차단한다.
 * - lock된 박스, 빈 공간, document 우클릭은 무시한다.
 * - 역할/position 변경 시 멀티 선택이면 모든 선택된 박스에 적용한다.
 * - `openForInsertedElement`로 삽입 후 단일 요소에 대한 메뉴를 열 수 있다.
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
}: UseEditorContextMenuOptions): UseEditorContextMenuResult => {
  const enabled = role === 'layout' || role === 'template';
  const [open, setOpen] = React.useState(false);
  const [anchorRect, setAnchorRect] = React.useState<DOMRect | null>(null);
  const targetRef = React.useRef<EditorContextMenuTarget>(null);
  const [contentType, setContentType] = React.useState<'box' | 'paragraph' | 'image'>('box');
  const [fromContextMenu, setFromContextMenu] = React.useState(false);
  const [singleSelection, setSingleSelection] = React.useState(false);

  // ── EditManager contextMenu 이벤트 구독 ──────────────────────────
  // lock된 박스는 무시하고, 빈 공간/document 우클릭도 무시한다.
  React.useEffect(() => {
    if (!enabled) return;
    const manager = editManager.current;
    const handleContextMenu = (event: EditManagerEvent): void => {
      const detail = event.contextMenuDetail;
      if (!detail) return;
      const target = detail.element;
      if (!target || !(target instanceof LayoutBoxElement)) return;
      if (target.lock) return;
      const ct = target.contentType;
      if (ct !== 'image' && ct !== 'paragraph' && ct !== null) return;
      targetRef.current = target;
      setAnchorRect(new DOMRect(detail.mouseX, detail.mouseY, 0, 0));
      setContentType(ct === null ? 'box' : ct);
      setFromContextMenu(true);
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
    setFromContextMenu(false);
    setSingleSelection(false);
  }, []);

  const applyRole = React.useCallback((boxRole: BoxRole): void => {
    const target = targetRef.current;
    targetRef.current = null;
    setOpen(false);
    setAnchorRect(null);
    if (!target) return;
    if (fromContextMenu) {
      const targets = selectedLayoutsRef.current.length > 0 ? selectedLayoutsRef.current : [target];
      for (const t of targets) { t.role = boxRole; }
      syncDocumentDataFromElement();
      recomputeSelectionBoxStyle(targets);
    } else {
      target.role = boxRole;
      syncDocumentDataFromElement();
      recomputeSelectionBoxStyle([target]);
    }
  }, [fromContextMenu, selectedLayoutsRef, syncDocumentDataFromElement, recomputeSelectionBoxStyle]);

  const applyPosition = React.useCallback((position: BoxPosition): void => {
    const target = targetRef.current;
    if (!target) { close(); return; }
    if (fromContextMenu) {
      const targets = selectedLayoutsRef.current.length > 0 ? selectedLayoutsRef.current : [target];
      for (const t of targets) {
        if (t.position !== position) t.convertPosition(position);
      }
      syncDocumentDataFromElement();
      recomputeSelectionBoxStyle(targets);
    } else {
      if (target.position !== position) target.convertPosition(position);
      syncDocumentDataFromElement();
      recomputeSelectionBoxStyle([target]);
    }
    close();
  }, [fromContextMenu, selectedLayoutsRef, syncDocumentDataFromElement, recomputeSelectionBoxStyle, close]);

  const handleDelete = React.useCallback((): void => {
    close();
    onDeleteRequest();
  }, [close, onDeleteRequest]);

  // ── 삽입 후 메뉴 오픈 ────────────────────────────────────────────
  const openForInsertedElement = React.useCallback((element: LayoutBoxElement): void => {
    if (!enabled) return;
    const ct = element.contentType;
    if (ct !== 'image' && ct !== 'paragraph' && ct !== null) return;
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    targetRef.current = element;
    setAnchorRect(rect);
    setContentType(ct === null ? 'box' : ct);
    setFromContextMenu(false);
    setSingleSelection(true);
    setOpen(true);
  }, []);

  // ── 메뉴 항목 memo ───────────────────────────────────────────────
  const items = React.useMemo<ContextMenuItemDescriptor[]>(() => {
    const baseOptions: ReadonlyArray<RoleOption> =
      contentType === 'image'
        ? IMAGE_ROLE_OPTIONS
        : contentType === 'paragraph'
          ? PARAGRAPH_ROLE_OPTIONS
          : EMPTY_BOX_ROLE_OPTIONS;
    // 우클릭 컨텍스트 메뉴일 때만 '선택 안함' 옵션을 맨 앞에 추가
    const options = fromContextMenu ? [NONE_ROLE_OPTION, ...baseOptions] : baseOptions;
    const label = ROLE_MENU_LABEL_BY_CONTENT_TYPE[contentType];
    const target = targetRef.current;
    const selected = selectedLayoutsRef.current;
    // 멀티 선택 시 모든 박스의 역할이 같을 때만 체크 표시
    const currentRole = target
      ? (selected.length > 0 && fromContextMenu
        ? (selected.every((b) => b.role === selected[0]!.role) ? selected[0]!.role : 'none')
        : target.role)
      : 'none';
    const menuItems: ContextMenuItemDescriptor[] = [
      { type: 'label', label },
      ...options.map((option: RoleOption): ContextMenuItemDescriptor => ({
        type: 'radio',
        label: option.label,
        checked: option.value === currentRole,
        onSelect: () => { applyRole(option.value); },
      })),
    ];

    if (fromContextMenu && target) {
      // 멀티 선택 시 모든 박스의 position이 같을 때만 체크 표시
      const currentPosition = selected.length > 0
        ? (selected.every((b) => b.position === selected[0]!.position) ? selected[0]!.position : null)
        : target.position;
      menuItems.push(
        { type: 'separator' },
        { type: 'label', label: '위치모드' },
        { type: 'radio', label: '정적 (컬럼기반)', checked: currentPosition === 'static', onSelect: () => { applyPosition('static'); } },
        { type: 'radio', label: '절대 (㎜좌표)', checked: currentPosition === 'absolute', onSelect: () => { applyPosition('absolute'); } },
        { type: 'separator' },
        { type: 'item', label: '삭제', destructive: true, onSelect: handleDelete },
      );
      if (singleSelection) {
        menuItems.push(
          { type: 'separator' },
          { type: 'label', label: `위치: ${target.absLeft.toFixed(1)}㎜ x ${target.absTop.toFixed(1)}㎜` },
          { type: 'label', label: `크기: ${target.absWidth.toFixed(1)}㎜ x ${target.absHeight.toFixed(1)}㎜` },
        );
      }
    }

    return menuItems;
  }, [applyRole, applyPosition, handleDelete, contentType, fromContextMenu, singleSelection, open, selectedLayoutsRef]);

  return { open, anchorRect, items, onClose: close, openForInsertedElement };
};