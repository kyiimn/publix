import type { FrameRole } from 'layout-element/react';

/**
 * LayoutEditor의 역할을 나타내는 타입.
 * - `'layout'`: 전체 레이아웃 편집 (모든 frame 편집 가능, ad/header 제외)
 * - `'template'`: 템플릿 편집 (layout과 동일 권한, priority 필드 표시)
 * - `'header'`: 면머리 frame만 편집
 * - `'ad'`: 광고 frame만 편집
 * - `'viewer'`: 읽기 전용 (모든 frame 잠금)
 */
export type LayoutEditorRole = 'layout' | 'template' | 'header' | 'ad' | 'viewer';

/**
 * 보호된 FrameRole 집합 — `layout`/`template` 모드에서도 잠금 처리된다.
 */
export const PROTECTED_ROLES: ReadonlySet<FrameRole> = new Set(['ad', 'header']);

export type RoleOption = { value: FrameRole; label: string };

/**
 * contentType별 선택 가능한 FrameRole 옵션.
 *
 * `frame`는 빈 프레임(자식 없음)에 사용하고, `frameWithHeader`는 `editorRole`이
 * `'header'`일 때 사용한다. `imageWithAd`는 `editorRole`이 `'ad'`일 때 사용한다.
 */
export const ROLE_OPTIONS_BY_CONTENT_TYPE = {
  image: [{ value: 'image', label: '이미지' }] as const satisfies ReadonlyArray<RoleOption>,
  imageWithAd: [{ value: 'image', label: '이미지' }] as const satisfies ReadonlyArray<RoleOption>,
  textFrame: [
    { value: 'title', label: '제목' },
    { value: 'body', label: '본문' },
    { value: 'caption', label: '캡션' },
  ] as const satisfies ReadonlyArray<RoleOption>,
  frame: [
    { value: 'group-article', label: '기사 그룹' },
    { value: 'group-image', label: '이미지 그룹' },
  ] as const satisfies ReadonlyArray<RoleOption>,
  frameWithHeader: [
    { value: 'group-article', label: '기사 그룹' },
    { value: 'group-image', label: '이미지 그룹' },
  ] as const satisfies ReadonlyArray<RoleOption>,
} as const;

/**
 * 빈 프레임 삽입 직후 컨텍스트 메뉴에서 선택할 FrameRole 옵션.
 * 컨텍스트 메뉴 상단에 '프레임 역할' 라벨이 별도로 표시되므로,
 * 본 목록에는 역할 후보만 포함한다.
 */
export const EMPTY_BOX_ROLE_OPTIONS: ReadonlyArray<RoleOption> = [
  { value: 'group-article', label: '기사 그룹' },
  { value: 'group-image', label: '이미지 그룹' },
];

export const NONE_ROLE_OPTION: RoleOption = { value: 'none', label: '선택 안함' };

export const IMAGE_ROLE_OPTIONS: ReadonlyArray<RoleOption> = [
  { value: 'image', label: '이미지' },
];

export const PARAGRAPH_ROLE_OPTIONS: ReadonlyArray<RoleOption> = [
  { value: 'title', label: '제목' },
  { value: 'body', label: '본문' },
  { value: 'caption', label: '캡션' },
];

export const ROLE_MENU_LABEL_BY_CONTENT_TYPE: Record<'frame' | 'text-frame' | 'image' | 'table', string> = {
  frame: '역할',
  'text-frame': '역할',
  image: '역할',
  table: '역할',
};

/**
 * contentType과 editorRole에 따라 선택 가능한 FrameRole을 필터링한다.
 *
 * @param contentType - 프레임의 content 타입. `null`은 빈 프레임
 * @param editorRole - LayoutEditor의 역할
 * @returns 필터링된 FrameRole 옵션 배열
 */
export const getRoleOptions = (
  contentType: 'image' | 'text-frame' | 'table' | null | undefined,
  editorRole: LayoutEditorRole | undefined,
): ReadonlyArray<RoleOption> => {
  if (contentType === 'image') {
    return editorRole === 'ad'
      ? ROLE_OPTIONS_BY_CONTENT_TYPE.imageWithAd
      : ROLE_OPTIONS_BY_CONTENT_TYPE.image;
  }
  if (contentType === 'text-frame') {
    return ROLE_OPTIONS_BY_CONTENT_TYPE.textFrame;
  }
  return editorRole === 'header'
    ? ROLE_OPTIONS_BY_CONTENT_TYPE.frameWithHeader
    : ROLE_OPTIONS_BY_CONTENT_TYPE.frame;
};