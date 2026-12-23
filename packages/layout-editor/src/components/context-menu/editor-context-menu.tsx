import * as React from 'react';
import { createPortal } from 'react-dom';
import { CheckIcon, ChevronRightIcon } from 'lucide-react';
import { cn, Kbd, KbdGroup } from '@publix/ui';

/**
 * 단축키 토큰 배열.
 *
 * - 실제 키(예: `'Ctrl'`, `'Delete'`, `']'`)는 `<Kbd>` 키캡으로 렌더링된다.
 * - `'+'`는 동시 조합 구분자(회색 +).
 * - `'/'`는 대체 키 구분자(회색 /).
 *
 * `apps/cts/layout/src/components/toolbar/editor-shortcut-data.ts`의
 * `ShortcutEntry.keys`와 동일한 인코딩을 사용한다.
 *
 * @example
 * ['Ctrl', '+', 'Shift', '+', ']'] // Ctrl + Shift + ]
 * ['Delete', '/', 'Backspace']     // Delete / Backspace
 */
export type ShortcutTokens = readonly string[];

/**
 * 컨텍스트 메뉴 항목 디스크립터.
 *
 * - `item`: 클릭 가능한 메뉴 항목. `destructive`는 위험 액션 스타일,
 *   `disabled`는 상호작용 차단. `shortcut`을 주면 우측에 단축키 표시.
 * - `label`: 비대화형 그룹 제목.
 * - `separator`: 그룹 간 가로 구분선.
 * - `submenu`: hover/focus 시 하위 메뉴를 펼친다.
 * - `radio`: 단일 선택 항목. `checked`가 true면 좌측에 표시기가 표시된다.
 *
 * @example
 * const items: ContextMenuItemDescriptor[] = [
 *   { type: 'label', label: '프레임 역할' },
 *   { type: 'radio', label: '기사 그룹', checked: true, onSelect: () => setRole('group-article') },
 *   { type: 'radio', label: '이미지 그룹', checked: false, onSelect: () => setRole('group-image') },
 *   { type: 'separator' },
 *   { type: 'submenu', label: '정렬', items: [
 *     { type: 'item', label: '왼쪽', onSelect: () => align('left') },
 *   ]},
 *   { type: 'item', label: '삭제', destructive: true, shortcut: ['Delete', '/', 'Backspace'], onSelect: () => remove() },
 * ];
 */
export type ContextMenuItemDescriptor =
  | {
      type: 'item';
      label: string;
      onSelect: () => void;
      destructive?: boolean;
      disabled?: boolean;
      shortcut?: ShortcutTokens;
    }
  | { type: 'label'; label: string }
  | { type: 'separator' }
  | {
      type: 'submenu';
      label: string;
      items: ContextMenuItemDescriptor[];
      disabled?: boolean;
    }
  | {
      type: 'radio';
      label: string;
      checked: boolean;
      onSelect: () => void;
      disabled?: boolean;
    };

/**
 * 범용 프로그래밍 방식 컨텍스트 메뉴.
 *
 * shadcn `ContextMenu`는 브라우저 우클릭(`contextmenu` DOM 이벤트)에 종속되어
 * 삽입 직후와 같이 코드로 위치를 지정해 열 수 없다. 본 컴포넌트는 뷰포트 고정
 * (`position: fixed`) 팝업을 직접 렌더링하여 주어진 좌표/요소 위치에 메뉴를 띄운다.
 *
 * 빈 프레임 삽입 후 역할 선택, 요소 우클릭 컨텍스트 메뉴 등에서 재사용한다.
 *
 * @param open - 메뉴 표시 여부
 * @param anchorRect - 메뉴를 띄울 기준 위치(뷰포트 좌표). 보통 대상 요소의 `getBoundingClientRect()`
 * @param items - 메뉴 항목 목록 (`ContextMenuItemDescriptor[]`)
 * @param onClose - 메뉴 외부 클릭·ESC·창 blur 등 닫힘 요청 시 호출
 */
export type EditorContextMenuProps = {
  open: boolean;
  anchorRect: DOMRect | null;
  items: ContextMenuItemDescriptor[];
  onClose: () => void;
};

const estimateMenuSize = (items: ContextMenuItemDescriptor[]): { width: number; height: number } => {
  const itemHeight = 24;
  const separatorHeight = 9;
  let maxWidth = 0;
  for (const item of items) {
    if (item.type === 'separator') continue;
    const labelWidth = item.label.length * 12 + 32 + (item.type === 'radio' ? 20 : 0) + (item.type === 'submenu' ? 20 : 0);
    const shortcutWidth = item.type === 'item' && item.shortcut ? item.shortcut.length * 20 + 8 : 0;
    maxWidth = Math.max(maxWidth, labelWidth + shortcutWidth);
  }
  const width = Math.max(144, maxWidth);
  const separatorCount = items.filter((i) => i.type === 'separator').length;
  const height = (items.length - separatorCount) * itemHeight + separatorCount * separatorHeight + 8;
  return { width, height };
};

const computeMenuPosition = (
  anchor: DOMRect,
  menuSize: { width: number; height: number },
): { left: number; top: number } => {
  const margin = 4;
  const preferLeft = anchor.right + menuSize.width + margin <= window.innerWidth;
  const preferTop = anchor.bottom + menuSize.height + margin <= window.innerHeight;

  const left = preferLeft
    ? anchor.right + margin
    : Math.max(margin, anchor.left - menuSize.width - margin);
  const top = preferTop
    ? anchor.top
    : Math.max(margin, anchor.bottom - menuSize.height);
  return { left, top };
};

/**
 * 프로그래밍 방식으로 뷰포트 고정 위치에 뜨는 범용 컨텍스트 메뉴.
 *
 * @param props - {@link EditorContextMenuProps}
 * @returns React 요소. `open === false`면 null
 *
 * @example
 * ```tsx
 * <EditorContextMenu
 *   open={menuOpen}
 *   anchorRect={anchorRect}
 *   items={[
 *     { type: 'item', label: '역할: 기사 그룹', onSelect: () => applyRole('group-article') },
 *     { type: 'separator' },
 *     { type: 'item', label: '삭제', onSelect: removeFrame, destructive: true },
 *   ]}
 *   onClose={() => setMenuOpen(false)}
 * />
 * ```
 */
type EditorSubmenuProps = {
  label: string;
  items: ContextMenuItemDescriptor[];
  disabled?: boolean;
  onClose: () => void;
};

/**
 * 서브메뉴 컴포넌트. 부모 메뉴 항목에 hover/focus 시 우측에 하위 메뉴를 펼친다.
 */
function EditorSubmenu({ label, items, disabled, onClose }: EditorSubmenuProps): React.ReactElement {
  const [open, setOpen] = React.useState(false);
  const triggerRef = React.useRef<HTMLDivElement>(null);
  const submenuRef = React.useRef<HTMLDivElement>(null);
  const closeTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelCloseTimer = (): void => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const scheduleClose = (): void => {
    cancelCloseTimer();
    closeTimerRef.current = setTimeout(() => {
      setOpen(false);
      closeTimerRef.current = null;
    }, 1);
  };

  const handleEnter = (): void => {
    if (disabled) return;
    cancelCloseTimer();
    setOpen(true);
  };

  const handleLeave = (): void => {
    scheduleClose();
  };

  const handleSubmenuEnter = (): void => {
    cancelCloseTimer();
  };

  React.useEffect(() => {
    return () => cancelCloseTimer();
  }, []);

  const triggerRect = triggerRef.current?.getBoundingClientRect();
  const submenuStyle = React.useMemo<React.CSSProperties>(() => {
    if (!triggerRect) return { display: 'none' };
    const width = 144;
    const preferRight = triggerRect.right + width <= window.innerWidth;
    const left = preferRight
      ? triggerRect.right - 2
      : Math.max(0, triggerRect.left - width + 2);
    return { left, top: triggerRect.top };
  }, [triggerRect]);

  return (
    <div
      ref={triggerRef}
      role="menuitem"
      tabIndex={disabled ? -1 : 0}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-disabled={disabled}
      className={cn(
        'flex cursor-default items-center gap-2 rounded-sm px-(--menu-item-px) py-(--menu-item-py)',
        'text-[length:var(--control-font)] outline-none select-none',
        'hover:bg-accent hover:text-accent-foreground',
        'focus-visible:bg-accent focus-visible:text-accent-foreground',
        disabled && 'pointer-events-none opacity-50',
      )}
      onMouseEnter={handleEnter}
      onMouseLeave={handleLeave}
      onFocus={handleEnter}
      onKeyDown={(e) => {
        if (disabled) return;
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowRight') {
          e.preventDefault();
          setOpen(true);
        }
      }}
    >
      {label}
      <ChevronRightIcon className="ml-auto size-3.5" />
      {open && (
        <div
          ref={submenuRef}
          role="menu"
          className={cn(
            'fixed z-100000 min-w-36 origin-top-left overflow-x-hidden overflow-y-auto',
            'rounded-md border bg-popover p-1 text-popover-foreground shadow-lg',
            'outline-none',
            'animate-in fade-in-0 zoom-in-95 duration-100',
          )}
          style={submenuStyle}
          onMouseEnter={handleSubmenuEnter}
          onMouseLeave={handleLeave}
        >
          {items.map((subItem, subIndex) => {
            if (subItem.type === 'separator') {
              return <div key={`sep-${subIndex}`} className="-mx-1 my-1 h-px bg-border" />;
            }
            if (subItem.type === 'label') {
              return (
                <div
                  key={`label-${subIndex}`}
                  className="px-(--menu-item-px) py-(--menu-item-py) text-xs font-medium text-muted-foreground/70 select-none"
                >
                  {subItem.label}
                </div>
              );
            }
            if (subItem.type === 'radio') {
              return (
                <div
                  key={`radio-${subIndex}`}
                  role="menuitemradio"
                  aria-checked={subItem.checked}
                  tabIndex={subItem.disabled ? -1 : 0}
                  aria-disabled={subItem.disabled}
                  className={cn(
                    'relative flex cursor-default items-center gap-2 rounded-sm px-(--menu-item-px) py-(--menu-item-py) pr-7',
                    'text-[length:var(--control-font)] outline-none select-none',
                    'hover:bg-accent hover:text-accent-foreground',
                    'focus-visible:bg-accent focus-visible:text-accent-foreground',
                    subItem.disabled && 'pointer-events-none opacity-50',
                  )}
                  onClick={() => {
                    if (subItem.disabled) return;
                    subItem.onSelect();
                    onClose();
                  }}
                  onKeyDown={(e) => {
                    if (subItem.disabled) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      subItem.onSelect();
                      onClose();
                    }
                  }}
                >
                  <span className="pointer-events-none absolute right-2 flex size-4 items-center justify-center">
                    {subItem.checked && <CheckIcon className="size-3.5" />}
                  </span>
                  {subItem.label}
                </div>
              );
            }
            if (subItem.type === 'submenu') {
              return (
                <EditorSubmenu
                  key={`sub-${subIndex}`}
                  label={subItem.label}
                  items={subItem.items}
                  disabled={subItem.disabled}
                  onClose={onClose}
                />
              );
            }
            return (
              <div
                key={subItem.label}
                role="menuitem"
                tabIndex={subItem.disabled ? -1 : 0}
                aria-disabled={subItem.disabled}
                className={cn(
                  'flex cursor-default items-center gap-2 rounded-sm px-(--menu-item-px) py-(--menu-item-py)',
                  'text-[length:var(--control-font)] outline-none select-none',
                  'hover:bg-accent hover:text-accent-foreground',
                  'focus-visible:bg-accent focus-visible:text-accent-foreground',
                  subItem.destructive && 'text-destructive hover:bg-destructive/10 hover:text-destructive focus-visible:bg-destructive/10 focus-visible:text-destructive',
                  subItem.disabled && 'pointer-events-none opacity-50',
                )}
                onClick={() => {
                  if (subItem.disabled) return;
                  subItem.onSelect();
                  onClose();
                }}
                onKeyDown={(e) => {
                  if (subItem.disabled) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    subItem.onSelect();
                    onClose();
                  }
                }}
              >
                {subItem.label}
                {subItem.shortcut && (
                  <KbdGroup className="ml-auto">
                    {subItem.shortcut.map((token, i) => (
                      <Kbd key={`${token}-${i}`}>{token}</Kbd>
                    ))}
                  </KbdGroup>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function EditorContextMenu({
  open,
  anchorRect,
  items,
  onClose,
}: EditorContextMenuProps): React.ReactElement | null {
  const menuRef = React.useRef<HTMLDivElement>(null);
  const [measuredSize, setMeasuredSize] = React.useState<{ width: number; height: number } | null>(null);

  React.useLayoutEffect(() => {
    if (!open || !anchorRect) {
      setMeasuredSize(null);
      return;
    }
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      setMeasuredSize((prev) =>
        prev && prev.width === rect.width && prev.height === rect.height
          ? prev
          : { width: rect.width, height: rect.height },
      );
    }
  }, [open, anchorRect, items]);

  React.useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose]);

  React.useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: PointerEvent): void => {
      const menu = menuRef.current;
      if (menu && menu.contains(e.target as Node)) return;
      onClose();
    };
    window.addEventListener('pointerdown', handlePointerDown, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
    };
  }, [open, onClose]);

  React.useEffect(() => {
    if (!open) return;
    const handleBlur = (): void => {
      onClose();
    };
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('blur', handleBlur);
    };
  }, [open, onClose]);

  if (!open || !anchorRect || items.length === 0) return null;

  const isMeasured = measuredSize !== null;
  const { left, top } = isMeasured
    ? computeMenuPosition(anchorRect, measuredSize)
    : { left: anchorRect.left, top: anchorRect.top };

  const menuNode = (
    <div
      ref={menuRef}
      role="menu"
      aria-orientation="vertical"
      className={cn(
        'fixed z-100000 min-w-36 overflow-x-hidden overflow-y-auto',
        'rounded-md border bg-popover p-1 text-popover-foreground shadow-lg',
        'outline-none',
      )}
      style={isMeasured ? { left, top } : { left, top, visibility: 'hidden' }}
    >
      {items.map((item, index) => {
        if (item.type === 'separator') {
          return <div key={`sep-${index}`} className="-mx-1 my-1 h-px bg-border" />;
        }
        if (item.type === 'label') {
          return (
            <div
              key={`label-${index}`}
              className="px-(--menu-item-px) py-(--menu-item-py) text-xs font-medium text-muted-foreground/70 select-none"
            >
              {item.label}
            </div>
          );
        }
        if (item.type === 'radio') {
          return (
            <div
              key={`radio-${index}`}
              role="menuitemradio"
              aria-checked={item.checked}
              tabIndex={item.disabled ? -1 : 0}
              aria-disabled={item.disabled}
              className={cn(
                'relative flex cursor-default items-center gap-2 rounded-sm px-(--menu-item-px) py-(--menu-item-py) pr-7',
                'text-[length:var(--control-font)] outline-none select-none',
                'hover:bg-accent hover:text-accent-foreground',
                'focus-visible:bg-accent focus-visible:text-accent-foreground',
                item.disabled && 'pointer-events-none opacity-50',
              )}
              onClick={() => {
                if (item.disabled) return;
                item.onSelect();
              }}
              onKeyDown={(e) => {
                if (item.disabled) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  item.onSelect();
                }
              }}
            >
              <span className="pointer-events-none absolute right-2 flex size-4 items-center justify-center">
                {item.checked && <CheckIcon className="size-3.5" />}
              </span>
              {item.label}
            </div>
          );
        }
        if (item.type === 'submenu') {
          return (
            <EditorSubmenu key={`sub-${index}`} label={item.label} items={item.items} disabled={item.disabled} onClose={onClose} />
          );
        }
        return (
          <div
            key={item.label}
            role="menuitem"
            tabIndex={item.disabled ? -1 : 0}
            aria-disabled={item.disabled}
            className={cn(
              'flex cursor-default items-center gap-2 rounded-sm px-(--menu-item-px) py-(--menu-item-py)',
              'text-[length:var(--control-font)] outline-none select-none',
              'hover:bg-accent hover:text-accent-foreground',
              'focus-visible:bg-accent focus-visible:text-accent-foreground',
              item.destructive && 'text-destructive hover:bg-destructive/10 hover:text-destructive focus-visible:bg-destructive/10 focus-visible:text-destructive',
              item.disabled && 'pointer-events-none opacity-50',
            )}
            onClick={() => {
              if (item.disabled) return;
              item.onSelect();
            }}
            onKeyDown={(e) => {
              if (item.disabled) return;
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                item.onSelect();
              }
            }}
          >
            {item.label}
            {item.shortcut && (
              <KbdGroup className="ml-auto">
                {item.shortcut.map((token, i) => (
                  <Kbd key={`${token}-${i}`}>{token}</Kbd>
                ))}
              </KbdGroup>
            )}
          </div>
        );
      })}
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(menuNode, document.body) : menuNode;
}