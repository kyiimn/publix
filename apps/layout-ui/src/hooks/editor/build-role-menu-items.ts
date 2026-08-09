import type { BoxRole } from 'layout-element/react';
import type { ContextMenuItemDescriptor } from '@/components/editor/context-menu';
import {
  EMPTY_BOX_ROLE_OPTIONS,
  IMAGE_ROLE_OPTIONS,
  PARAGRAPH_ROLE_OPTIONS,
  ROLE_MENU_LABEL_BY_CONTENT_TYPE,
  type RoleOption,
} from '@/components/editor/box-role';

/**
 * 콘텐츠 타입별 역할 옵션을 반환한다.
 *
 * @param contentType - 박스 콘텐츠 타입 (`'box'` | `'paragraph'` | `'image'`)
 * @returns 해당 콘텐츠 타입에 대응하는 역할 옵션 배열
 *
 * @example
 * const options = getBaseRoleOptions('image'); // IMAGE_ROLE_OPTIONS
 */
export const getBaseRoleOptions = (contentType: 'box' | 'paragraph' | 'image' | 'table'): ReadonlyArray<RoleOption> => {
  switch (contentType) {
    case 'image':
      return IMAGE_ROLE_OPTIONS;
    case 'paragraph':
      return PARAGRAPH_ROLE_OPTIONS;
    case 'box':
    case 'table':
      return EMPTY_BOX_ROLE_OPTIONS;
  }
};

/**
 * 역할 선택 라벨 + radio 그룹 메뉴 항목을 생성한다.
 *
 * 각 radio 항목은 `option.value === currentRole`일 때 `checked: true`가 되며,
 * 클릭 시 `onSelectRole(option.value)`를 호출한다.
 *
 * @param contentType - 메뉴 라벨을 결정할 콘텐츠 타입
 * @param options - radio로 렌더링할 역할 옵션 배열 (NONE 옵션 포함 여부는 호출자가 결정)
 * @param currentRole - 현재 역할값 (같은 값에 `checked` 표시)
 * @param onSelectRole - radio 클릭 시 호출될 콜백
 * @returns `[label, ...radioItems]` 형태의 메뉴 항목 배열
 *
 * @example
 * const items = buildRoleMenuItems('paragraph', PARAGRAPH_ROLE_OPTIONS, 'body', applyRole);
 * // [{ type: 'label', label: '본문' }, { type: 'radio', label: '...', checked: ..., onSelect: ... }, ...]
 */
export const buildRoleMenuItems = (
  contentType: 'box' | 'paragraph' | 'image' | 'table',
  options: ReadonlyArray<RoleOption>,
  currentRole: string,
  onSelectRole: (role: BoxRole) => void,
): ContextMenuItemDescriptor[] => {
  const label = ROLE_MENU_LABEL_BY_CONTENT_TYPE[contentType];
  return [
    {
      type: 'submenu',
      label,
      items: options.map((option: RoleOption): ContextMenuItemDescriptor => ({
        type: 'radio',
        label: option.label,
        checked: option.value === currentRole,
        onSelect: () => { onSelectRole(option.value); },
      })),
    },
  ];
};