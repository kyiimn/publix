/**
 * EditorResourceRegistry — 호스트 앱이 기동 시 등록하는 에디터 UI 리소스 로더 레지스트리.
 *
 * `layout-element` 엔진의 `FontLoader.registerLoader` / `ColorRegistry.registerLoader`와
 * 동일한 정적 레지스트리 패턴으로, `@publix/layout-editor`가 백엔드 API 엔드포인트
 * (`/code/*`, `/storage/*`)나 `fetchApi`/`fetchBlob`을 전혀 알지 못하도록 격리한다.
 *
 * 호스트 앱(`apps/cts/layout`)은 `registerLayoutLoaders()`에서 엔진 로더와 함께
 * {@link EditorResourceRegistry.register}를 한 번 호출한다.
 */
import type { LayoutGuideSection } from '@publix/dto';
import type { CompanyUnitConfig } from './units';
import type { ColorOption, FontOption } from '../components/text-style/text-style-panel';
import type { RibbonStylePresetOption } from '../components/ribbon';

/**
 * 호스트가 등록할 수 있는 에디터 리소스 로더 집합.
 * 미등록 항목은 빈 배열/`undefined`/no-op으로 안전하게 폴백한다.
 */
export type EditorResourceLoaders = {
  /** 사용 가능한 글꼴 옵션 목록을 로드한다. */
  loadFonts?: () => Promise<FontOption[]>;
  /** 사용 가능한 CMYK 색상 옵션 목록을 로드한다. */
  loadColors?: () => Promise<ColorOption[]>;
  /** 사용 가능한 텍스트 스타일 프리셋 목록을 로드한다. */
  loadStylePresets?: () => Promise<RibbonStylePresetOption[]>;
  /** 업체별 조판 단위 설정을 로드한다. `undefined` 반환 시 기본값(mm/%/%)을 사용한다. */
  loadUnitConfig?: () => Promise<CompanyUnitConfig | undefined>;
  /** WebMCP 에이전트 가이드 섹션 마크다운을 로드한다 (`layout.guide.get`). */
  loadAgentGuide?: (section: LayoutGuideSection) => Promise<string | null>;
  /** `LayoutEditor` 언마운트 시 호스트 이미지 blob 캐시 등을 해제한다. */
  releaseImageCache?: () => void;
};

let registeredLoaders: EditorResourceLoaders = {};

/**
 * 에디터 UI 리소스 로더의 정적 레지스트리.
 *
 * @example
 * ```ts
 * EditorResourceRegistry.register({
 *   loadFonts: async () => [...],
 *   loadColors: async () => [...],
 *   loadStylePresets: async () => [...],
 *   loadUnitConfig: async () => ({ fontSize: 'Q', lineGap: 'H', letterSpacing: 'U' }),
 *   releaseImageCache: () => releaseLayoutImageCache(),
 * });
 * ```
 */
export const EditorResourceRegistry = {
  /**
   * 호스트 리소스 로더를 등록(병합)한다.
   *
   * @param loaders - 등록할 로더 함수들
   * @returns 없음
   * @throws 없음
   */
  register: (loaders: EditorResourceLoaders): void => {
    registeredLoaders = { ...registeredLoaders, ...loaders };
  },

  /**
   * 등록된 모든 로더를 초기화한다 (테스트 격리용).
   *
   * @returns 없음
   * @throws 없음
   */
  reset: (): void => {
    registeredLoaders = {};
  },

  /**
   * 등록된 글꼴 로더를 호출한다. 미등록 시 빈 배열을 반환한다.
   *
   * @returns 글꼴 옵션 배열
   * @throws 로더가 던진 예외 전파
   */
  loadFonts: async (): Promise<FontOption[]> =>
    registeredLoaders.loadFonts ? registeredLoaders.loadFonts() : [],

  /**
   * 등록된 색상 로더를 호출한다. 미등록 시 빈 배열을 반환한다.
   *
   * @returns CMYK 색상 옵션 배열
   * @throws 로더가 던진 예외 전파
   */
  loadColors: async (): Promise<ColorOption[]> =>
    registeredLoaders.loadColors ? registeredLoaders.loadColors() : [],

  /**
   * 등록된 스타일 프리셋 로더를 호출한다. 미등록 시 빈 배열을 반환한다.
   *
   * @returns 스타일 프리셋 옵션 배열
   * @throws 로더가 던진 예외 전파
   */
  loadStylePresets: async (): Promise<RibbonStylePresetOption[]> =>
    registeredLoaders.loadStylePresets ? registeredLoaders.loadStylePresets() : [],

  /**
   * 등록된 조판 단위 설정 로더를 호출한다. 미등록 시 `undefined`를 반환한다.
   *
   * @returns 조판 단위 설정 또는 `undefined`
   * @throws 로더가 던진 예외 전파
   */
  loadUnitConfig: async (): Promise<CompanyUnitConfig | undefined> =>
    registeredLoaders.loadUnitConfig ? registeredLoaders.loadUnitConfig() : undefined,

  /**
   * 등록된 에이전트 가이드 로더를 호출한다. 미등록 시 `null`을 반환한다.
   *
   * @param section - 조회할 가이드 섹션
   * @returns 마크다운 본문 또는 `null`
   * @throws 로더가 던진 예외 전파
   */
  loadAgentGuide: async (section: LayoutGuideSection): Promise<string | null> =>
    registeredLoaders.loadAgentGuide ? registeredLoaders.loadAgentGuide(section) : null,

  /**
   * 등록된 이미지 캐시 해제 콜백을 호출한다. 미등록 시 no-op.
   *
   * @returns 없음
   * @throws 없음
   */
  releaseImageCache: (): void => {
    registeredLoaders.releaseImageCache?.();
  },
};

