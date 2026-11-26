/**
 * 편집기 UI 상태를 영속화하기 위한 메타데이터.
 *
 * 지면편집·광고지면편집에서 저장 시 `pageData._editorMetadata`에
 * 직렬화하여 포함하고, 로드 시 이 값을 읽어 편집 UI를 복원한다.
 * 렌더링 엔진은 `_` 접두사 키를 무시하므로 문서 내용에 영향을 주지 않는다.
 *
 * 미리보기·지면모니터링에서는 저장하지도 불러오지도 않는다.
 *
 * @example
 * ```ts
 * // 저장 시
 * const data = editorRef.current?.getPageData();
 * const metadata = editorRef.current?.getEditorMetadata();
 * if (data && metadata) {
 *   data._editorMetadata = metadata;
 *   await fetchApi(`/editor/page-layout/${uid}/save`, {
 *     method: 'PUT',
 *     body: JSON.stringify({ pageData: data }),
 *   });
 * }
 *
 * // 로드 시
 * const result = await fetchApi(`/editor/page-layout/${uid}/open`);
 * const metadata = extractEditorMetadata(result.pageData);
 * // metadata를 LayoutEditor의 initialEditorMetadata prop으로 전달
 * ```
 */

import type { ZoomMode, ToolbarMode } from '../components';
import type { PageFocusMode } from '../components/page/page-focus';

/** Sidebar active tab type. */
export type SidebarTab = 'page' | 'frame' | 'article' | 'image' | 'pattern' | 'ad' | (string & {});

/** pageData에서 EditorMetadata를 저장하는 키. */
export const EDITOR_METADATA_KEY = '_editorMetadata' as const;

/**
 * 편집기 UI 상태를 영속화하는 메타데이터 타입.
 *
 * 모든 필드는 선택적(optional)이다. 과거 버전에서 저장된 데이터에
 * 필드가 누락되어도 안전하게 로드할 수 있도록 기본값으로 대체한다.
 */
export type EditorMetadata = {
  /**
   * 편집 도구 모드.
   * - `'select'`: 선택 모드 (기본값)
   * - `'layout-edit'`: 레이아웃 편집 모드
   * - `'text-edit'`: 텍스트 편집 모드
   * - `'image-edit'`: 이미지 편집 모드
   * - `'draw-frame'` | `'draw-title'` | `'draw-body'` | `'draw-image'` | `'draw-table'`: 삽입 모드
   */
  toolbarMode?: ToolbarMode;

  /**
   * 현재 선택된 레이아웃 요소의 ID 배열.
   * 빈 배열이면 선택 없음을 의미한다.
   */
  selectedElementIds?: string[];

  /**
   * 확대/축소 상태.
   * - `zoomMode`: 'auto' | 'width' | 'custom'
   * - `customZoom`: zoomMode가 'custom'일 때의 배율(%). 기본값 100.
   */
  zoom?: {
    mode: ZoomMode;
    customZoom: number;
  };

  /**
   * 스크롤 위치 (픽셀).
   * `previewScrollRef` 컨테이너의 scrollLeft, scrollTop 값.
   */
  scrollPosition?: {
    scrollLeft: number;
    scrollTop: number;
  };

  /**
   * 사이드바 열림 여부.
   */
  sidebarOpen?: boolean;

  /**
   * 사이드바 활성 탭.
   * 역할이 'ad'인 경우 'ad'로 고정.
   */
  sidebarTab?: SidebarTab;

  /**
   * 패널별 UI 상태 bag (예: 검색 필터). 키·값 형태는 각 패널(호스트)이 소유한다.
   * `useEditorPanelState` 훅으로 키 단위로 읽고 쓴다.
   */
  panelStates?: Record<string, unknown>;

  /**
   * 페이지 포커스 상태 (다중 페이지 문서의 활성 페이지).
   * - `mode`: 추적 방식 (선택/조작/보기/수동)
   * - `pageId`: 포커스 페이지 id — 세션마다 id가 재발급되는 파일은
   *   `pageNumber` 매칭으로 복원된다.
   */
  pageFocus?: {
    mode: PageFocusMode;
    pageId: string | null;
    pageNumber: number | null;
  };

  /**
   * 스냅 활성화 여부.
   */
  snapEnabled?: boolean;

  /**
   * 절대 모드(드로잉 기본 position) 활성화 여부.
   * - `true`: 그냥 그리면 절대(mm 좌표), Ctrl+그리면 정적(컬럼 그리드).
   * - `false`/미지정: 그냥 그리면 정적, Ctrl+그리면 절대 (현행).
   */
  absoluteInsertDefault?: boolean;

  /**
   * placeholder 테두리 표시 여부.
   */
  showPlaceholderBorders?: boolean;

  /**
   * 스레드 연결선 표시 여부 (휘발성 UI 프리퍼런스 — 엔진 데이터에 저장되지 않음).
   */
  showThreadConnectors?: boolean;

  /**
   * 눈금자 표시 여부.
   */
  showRulers?: boolean;
};

/**
 * pageData에서 `_editorMetadata` 키를 추출한다.
 *
 * `_editorMetadata` 키가 없거나 값이 객체가 아니면 `undefined`를 반환한다.
 * 렌더링 엔진은 이 키를 무시하므로 추출 후 pageData에서 제거할 필요는 없지만,
 * 렌더링 엔진에 전달하기 전에 제거하려면 {@link stripEditorMetadata}를 사용한다.
 *
 * @param pageData - 지면 JSON 데이터
 * @returns EditorMetadata 또는 undefined
 *
 * @example
 * ```ts
 * const result = await fetchApi(`/editor/page-layout/${uid}/open`);
 * const metadata = extractEditorMetadata(result.pageData);
 * if (metadata) {
 *   // metadata를 LayoutEditor의 initialEditorMetadata prop으로 전달
 * }
 * ```
 */
export const extractEditorMetadata = (
  pageData: Record<string, unknown> | null | undefined,
): EditorMetadata | undefined => {
  if (!pageData || typeof pageData !== 'object') return undefined;
  const metadata = pageData[EDITOR_METADATA_KEY];
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return undefined;
  return metadata as EditorMetadata;
};

/**
 * pageData에서 `_editorMetadata` 키를 제거한 새 객체를 반환한다.
 *
 * 렌더링 엔진은 `_` 접두사 키를 무시하므로 제거하지 않아도 되지만,
 * 데이터 정리를 위해 사용할 수 있다.
 *
 * @param pageData - 지면 JSON 데이터
 * @returns `_editorMetadata`가 제거된 새 객체 (원본 불변)
 *
 * @example
 * ```ts
 * const clean = stripEditorMetadata(pageData);
 * // clean에는 _editorMetadata 키가 없다
 * ```
 */
export const stripEditorMetadata = <T extends Record<string, unknown>>(
  pageData: T,
): Omit<T, typeof EDITOR_METADATA_KEY> => {
  const { [EDITOR_METADATA_KEY]: _, ...rest } = pageData;
  return rest as Omit<T, typeof EDITOR_METADATA_KEY>;
};

/**
 * pageData에 `_editorMetadata` 키를 삽입한 새 객체를 반환한다.
 *
 * 기존 `_editorMetadata` 키가 있으면 덮어쓴다.
 * 원본 pageData는 변경하지 않는다.
 *
 * @param pageData - 지면 JSON 데이터
 * @param metadata - 삽입할 EditorMetadata
 * @returns `_editorMetadata`가 포함된 새 객체
 *
 * @example
 * ```ts
 * const data = editorRef.current?.getPageData();
 * const metadata = editorRef.current?.getEditorMetadata();
 * if (data && metadata) {
 *   const withMeta = injectEditorMetadata(data, metadata);
 *   await fetchApi(`/editor/page-layout/${uid}/save`, {
 *     method: 'PUT',
 *     body: JSON.stringify({ pageData: withMeta }),
 *   });
 * }
 * ```
 */
export const injectEditorMetadata = <T extends Record<string, unknown>>(
  pageData: T,
  metadata: EditorMetadata,
): T & { _editorMetadata: EditorMetadata } => {
  return {
    ...pageData,
    [EDITOR_METADATA_KEY]: metadata,
  };
};