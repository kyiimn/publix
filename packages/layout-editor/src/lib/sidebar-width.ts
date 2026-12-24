/** 사이드바 기본 폭(px). */
export const SIDEBAR_DEFAULT_WIDTH = 400;
/** 사이드바 최소 폭(px). */
export const SIDEBAR_MIN_WIDTH = 320;
/** 사이드바 최대 폭(px). */
export const SIDEBAR_MAX_WIDTH = 560;
/** 드래그 폭이 이 값보다 작아지면 사이드바를 접는다(px). */
export const SIDEBAR_COLLAPSE_WIDTH = 200;

const STORAGE_KEY = 'publix.layout-editor.sidebar-width';

const clampSidebarWidth = (value: number): number =>
  Math.round(Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, value)));

/**
 * 이 브라우저에 저장된 사이드바 폭을 읽는다.
 *
 * 폭은 문서가 아니라 작업자 화면에 속하는 값이라 `EditorMetadata`에 넣지 않는다.
 *
 * @returns 허용 범위로 보정한 폭(px). 저장값이 없거나 읽을 수 없으면 기본 폭
 * @throws 없음 — 저장소 접근이 차단되면 기본 폭을 반환한다
 * @example
 * ```ts
 * const [width, setWidth] = React.useState(readSidebarWidth);
 * ```
 */
export const readSidebarWidth = (): number => {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)?.trim() ?? '';
    if (!/^\d+$/.test(raw)) return SIDEBAR_DEFAULT_WIDTH;
    return clampSidebarWidth(Number(raw));
  } catch {
    return SIDEBAR_DEFAULT_WIDTH;
  }
};

/**
 * 사이드바 폭을 이 브라우저에 저장한다.
 *
 * @param width - 확정된 폭(px)
 * @returns 없음
 * @throws 없음 — 저장소 접근이 차단되면 현재 화면에서만 폭이 유지된다
 * @example
 * ```ts
 * writeSidebarWidth(440);
 * ```
 */
export const writeSidebarWidth = (width: number): void => {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(clampSidebarWidth(width)));
  } catch {
    // 저장소가 차단된 환경: 폭 기억은 편의 기능이므로 편집을 막지 않는다.
  }
};
