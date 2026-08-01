import * as React from 'react';
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';

/**
 * 컨텍스트 메뉴 항목 디스크립터.
 *
 * - `item`: 클릭 가능한 메뉴 항목. `destructive`는 위험 액션 스타일,
 *   `disabled`는 상호작용 차단.
 * - `label`: 비대화형 그룹 제목.
 * - `separator`: 그룹 간 가로 구분선.
 * - `submenu`: hover/focus 시 하위 메뉴를 펼친다.
 * - `radio`: 단일 선택 항목. `checked`가 true면 좌측에 표시기가 표시된다.
 *
 * @example
 * const items: ContextMenuItemDescriptor[] = [
 *   { type: 'label', label: '박스 역할' },
 *   { type: 'radio', label: '기사 그룹', checked: true, onSelect: () => setRole('group-article') },
 *   { type: 'radio', label: '이미지 그룹', checked: false, onSelect: () => setRole('group-image') },
 *   { type: 'separator' },
 *   { type: 'submenu', label: '정렬', items: [
 *     { type: 'item', label: '왼쪽', onSelect: () => align('left') },
 *   ]},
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
    if (item.type === 'label') {
      return (
        <ContextMenuLabel key={`label-${index}`}>
          {item.label}
        </ContextMenuLabel>
      );
    }
    if (item.type === 'submenu') {
      return (
        <ContextMenuSub key={`sub-${index}`}>
          <ContextMenuSubTrigger disabled={item.disabled}>
            {item.label}
          </ContextMenuSubTrigger>
          <ContextMenuSubContent>
            {renderContextMenuItems(item.items)}
          </ContextMenuSubContent>
        </ContextMenuSub>
      );
    }
    if (item.type === 'radio') {
      return (
        <ContextMenuCheckboxItem
          key={`radio-${index}`}
          checked={item.checked}
          disabled={item.disabled}
          onClick={item.onSelect}
          onSelect={item.onSelect}
        >
          {item.label}
        </ContextMenuCheckboxItem>
      );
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
export { ContextMenuCheckboxItem, ContextMenuLabel, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger } from '@/components/ui/context-menu';