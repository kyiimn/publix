import * as React from 'react';
import { LayoutFrameElement, type FrameRole } from 'layout-element/react';
import { ROLE_MENU_LABEL_BY_CONTENT_TYPE, type ContextMenuItemDescriptor, type LayoutEditorRole } from '../components/index';
import { getBaseRoleOptions } from './build-role-menu-items';

type InsertContextMenuTarget = LayoutFrameElement | null;

export type UseInsertContextMenuOptions = {
  syncPageDataFromElement: () => void;
  recomputeSelectionFrameStyle: (layouts: readonly LayoutFrameElement[]) => void;
  role: LayoutEditorRole;
};

export type UseInsertContextMenuResult = {
  open: boolean;
  anchorRect: DOMRect | null;
  items: ContextMenuItemDescriptor[];
  onClose: () => void;
  openForInsertedElement: (element: LayoutFrameElement) => void;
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
 * const insertMenu = useInsertContextMenu({ syncPageDataFromElement, ... });
 * insertMenu.openForInsertedElement(element);
 * <EditorContextMenu open={insertMenu.open} anchorRect={insertMenu.anchorRect} items={insertMenu.items} onClose={insertMenu.onClose} />
 */
export const useInsertContextMenu = ({
  syncPageDataFromElement,
  recomputeSelectionFrameStyle,
  role,
}: UseInsertContextMenuOptions): UseInsertContextMenuResult => {
  const enabled = role === 'layout' || role === 'template' || role === 'header';
  const [open, setOpen] = React.useState(false);
  const [anchorRect, setAnchorRect] = React.useState<DOMRect | null>(null);
  const targetRef = React.useRef<InsertContextMenuTarget>(null);
  const [contentType, setContentType] = React.useState<'frame' | 'text-frame' | 'image'>('frame');

  // ── 핸들러 ──────────────────────────────────────────────────────
  const close = React.useCallback((): void => {
    targetRef.current = null;
    setOpen(false);
    setAnchorRect(null);
  }, []);

  const applyRole = React.useCallback((frameRole: FrameRole): void => {
    const target = targetRef.current;
    targetRef.current = null;
    setOpen(false);
    setAnchorRect(null);
    if (!target) return;
    target.role = frameRole;
    syncPageDataFromElement();
    recomputeSelectionFrameStyle([target]);
  }, [syncPageDataFromElement, recomputeSelectionFrameStyle]);

  // ── 삽입 후 메뉴 오픈 ────────────────────────────────────────────
  const openForInsertedElement = React.useCallback((element: LayoutFrameElement): void => {
    if (!enabled) return;
    if (element.shape === 'line') return;
    const ct = element.contentType;
    if (ct !== 'image' && ct !== 'text-frame' && ct !== null) return;
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    targetRef.current = element;
    setAnchorRect(rect);
    setContentType(ct === null ? 'frame' : ct);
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