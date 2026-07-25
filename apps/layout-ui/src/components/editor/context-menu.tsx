import * as React from 'react';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';

/**
 * Context menu item descriptor used by editor panes (ad/article/image).
 *
 * - `item`: clickable menu entry. `destructive` styles it as a danger action;
 *   `disabled` blocks interaction.
 * - `separator`: renders a horizontal divider between groups.
 *
 * @example
 * const items: ContextMenuItemDescriptor[] = [
 *   { type: 'item', label: '편집', onSelect: () => openEditor(row) },
 *   { type: 'separator' },
 *   { type: 'item', label: '삭제', onSelect: () => deleteRow(row), destructive: true },
 * ];
 */
export type ContextMenuItemDescriptor =
  | {
      type: 'item';
      label: string;
      onSelect: () => void;
      destructive?: boolean;
      disabled?: boolean;
    }
  | { type: 'separator' };

/**
 * Render shadcn ContextMenu children from a declarative item descriptor list.
 *
 * @param items - declarative items produced by editor panes
 * @returns React nodes suitable as children of `ContextMenuContent`
 *
 * @example
 * <ContextMenuContent>
 *   {renderContextMenuItems(items)}
 * </ContextMenuContent>
 */
export function renderContextMenuItems(
  items: ContextMenuItemDescriptor[],
): React.ReactNode[] {
  return items.map((item, index) => {
    if (item.type === 'separator') {
      return <ContextMenuSeparator key={`sep-${index}`} />;
    }
    return (
      <ContextMenuItem
        key={item.label}
        variant={item.destructive ? 'destructive' : 'default'}
        disabled={item.disabled}
        onClick={item.onSelect}
      >
        {item.label}
      </ContextMenuItem>
    );
  });
}

export {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
};