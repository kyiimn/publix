import * as React from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';

export type ContextMenuItem =
  | { type: 'item'; label: string; onSelect: () => void; destructive?: boolean; disabled?: boolean }
  | { type: 'separator' };

type ContextMenuState = {
  open: boolean;
  x: number;
  y: number;
};

type UseContextMenuResult = {
  state: ContextMenuState;
  open: (x: number, y: number) => void;
  close: () => void;
  handleContextMenu: (event: React.MouseEvent) => void;
};

const INITIAL_STATE: ContextMenuState = { open: false, x: 0, y: 0 };

const useContextMenu = (): UseContextMenuResult => {
  const [state, setState] = React.useState<ContextMenuState>(INITIAL_STATE);

  const open = React.useCallback((x: number, y: number): void => {
    setState({ open: true, x, y });
  }, []);

  const close = React.useCallback((): void => {
    setState((prev) => (prev.open ? { ...prev, open: false } : prev));
  }, []);

  const handleContextMenu = React.useCallback((event: React.MouseEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    setState({ open: true, x: event.clientX, y: event.clientY });
  }, []);

  return { state, open, close, handleContextMenu };
};

type ContextMenuOverlayProps = {
  state: ContextMenuState;
  items: ContextMenuItem[];
  onClose: () => void;
};

const ADJUST_OFFSET = 4;

const ContextMenuOverlay = ({ state, items, onClose }: ContextMenuOverlayProps): React.ReactElement | null => {
  React.useEffect((): (() => void) => {
    if (!state.open) return (): void => {};
    const handlePointerDown = (e: MouseEvent): void => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-context-menu-content]')) return;
      onClose();
    };
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    const handleScroll = (): void => {
      onClose();
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, true);
    return (): void => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [state.open, onClose]);

  if (!state.open) return null;

  const x = Math.min(state.x, window.innerWidth - 160);
  const y = Math.min(state.y, window.innerHeight - (items.length * 32 + ADJUST_OFFSET));

  const handleSelect = (item: Extract<ContextMenuItem, { type: 'item' }>): void => {
    if (item.disabled) return;
    item.onSelect();
    onClose();
  };

  return createPortal(
    <div
      data-context-menu-content
      role="menu"
      style={{
        position: 'fixed',
        left: `${x}px`,
        top: `${y}px`,
        zIndex: 9999,
      }}
      className="min-w-40 rounded-lg border bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10"
    >
      {items.map((item, index) => {
        if (item.type === 'separator') {
          return <div key={`sep-${index}`} className="my-1 h-px bg-border" role="separator" />;
        }
        return (
          <button
            key={item.label}
            type="button"
            role="menuitem"
            disabled={item.disabled}
            onClick={(): void => handleSelect(item)}
            className={cn(
              'flex w-full items-center rounded px-2 py-1.5 text-left text-sm outline-none transition-colors',
              'hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground',
              'disabled:pointer-events-none disabled:opacity-50',
              item.destructive && 'text-destructive hover:bg-destructive/10 hover:text-destructive focus:bg-destructive/10 focus:text-destructive',
            )}
          >
            {item.label}
          </button>
        );
      })}
    </div>,
    document.body,
  );
};

export { useContextMenu, ContextMenuOverlay };