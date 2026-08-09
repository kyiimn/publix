import type { BoxRole } from 'layout-element/react';

/**
 * LayoutEditor의 역할을 나타내는 타입.
 * - `'layout'`: 전체 레이아웃 편집 (모든 box 편집 가능, ad/header 제외)
 * - `'template'`: 템플릿 편집 (layout과 동일 권한, priority 필드 표시)
 * - `'header'`: 면머리 box만 편집
 * - `'ad'`: 광고 box만 편집
 * - `'viewer'`: 읽기 전용 (모든 box 잠금)
 */
export type LayoutEditorRole = 'layout' | 'template' | 'header' | 'ad' | 'viewer';

/**
 * 보호된 BoxRole 집합 — `layout`/`template` 모드에서도 잠금 처리된다.
 */
export const PROTECTED_ROLES: ReadonlySet<BoxRole> = new Set(['ad', 'header']);

export type RoleOption = { value: BoxRole; label: string };

/**
 * contentType별 선택 가능한 BoxRole 옵션.
 *
 * `box`는 빈 박스(자식 없음)에 사용하고, `boxWithHeader`는 `editorRole`이
 * `'header'`일 때 사용한다. `imageWithAd`는 `editorRole`이 `'ad'`일 때 사용한다.
 */
export const ROLE_OPTIONS_BY_CONTENT_TYPE = {
  image: [{ value: 'image', label: '이미지' }] as const satisfies ReadonlyArray<RoleOption>,
  imageWithAd: [{ value: 'image', label: '이미지' }] as const satisfies ReadonlyArray<RoleOption>,
  paragraph: [
    { value: 'title', label: '제목' },
    { value: 'body', label: '본문' },
    { value: 'byline', label: '바이라인' },
    { value: 'caption', label: '캡션' },
  ] as const satisfies ReadonlyArray<RoleOption>,
  box: [
    { value: 'group-article', label: '기사 그룹' },
    { value: 'group-image', label: '이미지 그룹' },
  ] as const satisfies ReadonlyArray<RoleOption>,
  boxWithHeader: [
    { value: 'group-article', label: '기사 그룹' },
    { value: 'group-image', label: '이미지 그룹' },
  ] as const satisfies ReadonlyArray<RoleOption>,
} as const;

/**
 * 빈 박스 삽입 직후 컨텍스트 메뉴에서 선택할 BoxRole 옵션.
 * 컨텍스트 메뉴 상단에 '박스 역할' 라벨이 별도로 표시되므로,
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
  { value: 'byline', label: '바이라인' },
  { value: 'caption', label: '캡션' },
];

export const ROLE_MENU_LABEL_BY_CONTENT_TYPE: Record<'box' | 'paragraph' | 'image' | 'table', string> = {
  box: '역할',
  paragraph: '역할',
  image: '역할',
  table: '역할',
};

/**
 * contentType과 editorRole에 따라 선택 가능한 BoxRole을 필터링한다.
 *
 * @param contentType - 박스의 content 타입. `null`은 빈 박스
 * @param editorRole - LayoutEditor의 역할
 * @returns 필터링된 BoxRole 옵션 배열
 */
export const getRoleOptions = (
  contentType: 'image' | 'paragraph' | 'table' | null | undefined,
  editorRole: LayoutEditorRole | undefined,
): ReadonlyArray<RoleOption> => {
  if (contentType === 'image') {
    return editorRole === 'ad'
      ? ROLE_OPTIONS_BY_CONTENT_TYPE.imageWithAd
      : ROLE_OPTIONS_BY_CONTENT_TYPE.image;
  }
  if (contentType === 'paragraph') {
    return ROLE_OPTIONS_BY_CONTENT_TYPE.paragraph;
  }
  return editorRole === 'header'
    ? ROLE_OPTIONS_BY_CONTENT_TYPE.boxWithHeader
    : ROLE_OPTIONS_BY_CONTENT_TYPE.box;
};