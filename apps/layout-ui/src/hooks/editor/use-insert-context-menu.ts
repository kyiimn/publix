import * as React from 'react';
import type { BoxRole } from 'layout-element/react';
import { LayoutBoxElement } from 'layout-element/react';
import type { ContextMenuItemDescriptor } from '@/components/editor/context-menu';
import { ROLE_MENU_LABEL_BY_CONTENT_TYPE, type LayoutEditorRole } from '@/components/editor/box-role';
import { getBaseRoleOptions } from '@/hooks/editor/build-role-menu-items';

type InsertContextMenuTarget = LayoutBoxElement | null;

export type UseInsertContextMenuOptions = {
  syncDocumentDataFromElement: () => void;
  recomputeSelectionBoxStyle: (layouts: readonly LayoutBoxElement[]) => void;
  role: LayoutEditorRole;
};

export type UseInsertContextMenuResult = {
  open: boolean;
  anchorRect: DOMRect | null;
  items: ContextMenuItemDescriptor[];
  onClose: () => void;
  openForInsertedElement: (element: LayoutBoxElement) => void;
};

/**
 * 삽입(insert) 직후 자동으로 열리는 역할 선택 컨텍스트 메뉴를 관리하는 훅.
 *
 * - 삽입된 단일 요소에 대해서만 동작한다 (멀티 선택 미지원).
 * - 역할(radio) 선택만 노출한다. 위치 모드·삭제·정보 표시는 없다.
 * - '선택 안함' 옵션은 우클릭 메뉴에만 있고 insert 메뉴에는 없다.
 * - 브라우저 기본 `contextmenu` 이벤트 차단은 `useEditorContextMenu`가 담당한다.
 *
 * @param options - {@link UseInsertContextMenuOptions}
 * @returns insert 메뉴 상태 및 `openForInsertedElement` 트리거
 *
 * @example
 * const insertMenu = useInsertContextMenu({ syncDocumentDataFromElement, ... });
 * insertMenu.openForInsertedElement(element);
 * <EditorContextMenu open={insertMenu.open} anchorRect={insertMenu.anchorRect} items={insertMenu.items} onClose={insertMenu.onClose} />
 */
export const useInsertContextMenu = ({
  syncDocumentDataFromElement,
  recomputeSelectionBoxStyle,
  role,
}: UseInsertContextMenuOptions): UseInsertContextMenuResult => {
  const enabled = role === 'layout' || role === 'template' || role === 'header';
  const [open, setOpen] = React.useState(false);
  const [anchorRect, setAnchorRect] = React.useState<DOMRect | null>(null);
  const targetRef = React.useRef<InsertContextMenuTarget>(null);
  const [contentType, setContentType] = React.useState<'box' | 'paragraph' | 'image'>('box');

  // ── 핸들러 ──────────────────────────────────────────────────────
  const close = React.useCallback((): void => {
    targetRef.current = null;
    setOpen(false);
    setAnchorRect(null);
  }, []);

  const applyRole = React.useCallback((boxRole: BoxRole): void => {
    const target = targetRef.current;
    targetRef.current = null;
    setOpen(false);
    setAnchorRect(null);
    if (!target) return;
    target.role = boxRole;
    syncDocumentDataFromElement();
    recomputeSelectionBoxStyle([target]);
  }, [syncDocumentDataFromElement, recomputeSelectionBoxStyle]);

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
    setOpen(true);
  }, [enabled]);

  // ── 메뉴 항목 memo ───────────────────────────────────────────────
  // insert 메뉴는 단일 요소만 다루며 역할 선택만 노출한다.
  // 우클릭 메뉴와 달리 하위 메뉴를 거치지 않고 최상위에 라벨 + radio를 펼친다.
  // insert용에는 '선택 안함' 옵션이 없다 (우클릭 메뉴에만 존재).
  const items = React.useMemo<ContextMenuItemDescriptor[]>(() => {
    if (!open) return [];
    const options = getBaseRoleOptions(contentType);
    const target = targetRef.current;
    const currentRole = target ? target.role : 'none';
    const label = ROLE_MENU_LABEL_BY_CONTENT_TYPE[contentType];
    return [
      { type: 'label', label },
      ...options.map((option): ContextMenuItemDescriptor => ({
        type: 'radio',
        label: option.label,
        checked: option.value === currentRole,
        onSelect: () => { applyRole(option.value); },
      })),
    ];
  }, [applyRole, contentType, open]);

  return { open, anchorRect, items, onClose: close, openForInsertedElement };
};