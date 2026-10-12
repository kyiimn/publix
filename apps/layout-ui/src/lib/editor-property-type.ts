/**
 * LayoutEditor의 속성 설정 UI 모드.
 * - `'panel'` — 속성을 우측 사이드바의 "속성" 패널에 표시 (InDesign 스타일).
 * - `'toolbar'` — 속성을 상/하단 툴바에 표시 (기존 방식).
 */
export type EditorPropertyType = 'panel' | 'toolbar';

/** 속성 설정 UI 모드의 기본값. env 미설정 시 사용된다. */
export const DEFAULT_EDITOR_PROPERTY_TYPE: EditorPropertyType = 'panel';

/**
 * `VITE_EDITOR_PROPERTY_TYPE` env 값을 읽어 {@link EditorPropertyType}로 반환한다.
 *
 * `'toolbar'` 외의 값(미설정 포함)은 모두 `'panel'`로 간주한다.
 *
 * @returns 유효한 편집기 속성 UI 모드
 * @throws 없음 — env 값이 무효하거나 없으면 기본값 `'panel'`을 반환한다.
 *
 * @example
 * ```ts
 * const mode = getEditorPropertyType(); // 'panel' (기본) 또는 'toolbar'
 * ```
 */
export function getEditorPropertyType(): EditorPropertyType {
  return import.meta.env.VITE_EDITOR_PROPERTY_TYPE === 'toolbar' ? 'toolbar' : 'panel';
}
