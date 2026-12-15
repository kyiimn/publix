/**
 * Custom loader registration for layout-element's FontLoader and ColorRegistry.
 *
 * Font binaries are fetched with authentication via `fetchBlob` and converted
 * to `base64Data`, so `FontFace` uses `data:` URIs instead of making direct
 * URL requests that would fail with 401 on protected storage endpoints.
 *
 * Call `registerLayoutLoaders()` once at app startup, before any
 * `FontLoader.getInstance().init()` or `ColorRegistry.getInstance().init()`.
 *
 * @module layout-loader
 */

import {
  FontLoader,
  ColorRegistry,
  LayoutImageElement,
  type Font,
  type CMYKColorSet,
} from 'layout-element';
import {
  ColorRegistryEngineImpl,
  FontLoaderEngineImpl,
  detectOversetText,
  type DocumentData,
  type OversetTextReport,
} from 'layout-element/react';
import type {
  FontInfoListResponse,
  ColorInfoListResponse,
  FontMetaResponse,
  ColorMetaResponse,
  TextStylePresetListResponse,
  UnitInfoResponse,
} from '@publix/cts-dto';
import { fetchApi, fetchBlob, arrayBufferToBase64 } from '@publix/core';
import { EditorResourceRegistry } from '@publix/layout-editor';
import { loadCtsAgentGuide } from './cts-agent-guide';
import { imageUrlLoader, releaseLayoutImageCache } from './image-cache';

const getApiOrigin = (): string => import.meta.env.VITE_API_ORIGIN ?? '';

const fetchFontBase64 = async (uid: string): Promise<string> => {
  const buffer = await fetchBlob(`/storage/font/${uid}`);
  return arrayBufferToBase64(buffer);
};

const toFonts = async (items: FontInfoListResponse['items']): Promise<Font[]> => {
  const origin = getApiOrigin();

  return Promise.all(
    items.map(async (f): Promise<Font> => {
      const base64Data = await fetchFontBase64(f.uid);
      return {
        family: f.name,
        ttfFilename: `${origin}/storage/font/${f.uid}`,
        base64Data,
      };
    }),
  );
};

/**
 * Transform API `ColorInfoResponse[]` into layout-element's `CMYKColorSet`.
 *
 * Both the API and `CMYKColor` use 0–255 range for each channel,
 * so values are passed through without scaling.
 *
 * @param items - Color info items from `/code/color-info`
 * @returns A `CMYKColorSet` dictionary keyed by color name
 *
 * @example
 * ```ts
 * const colorSet = toColorSet(colorInfoItems);
 * // { red: { c: 0, m: 255, y: 255, k: 0 }, ... }
 * ```
 */
const toColorSet = (items: ColorInfoListResponse['items']): CMYKColorSet => {
  const colorSet: CMYKColorSet = {};
  for (const c of items) {
    colorSet[c.name] = {
      c: c.cyan,
      m: c.magenta,
      y: c.yellow,
      k: c.black,
    };
  }
  return colorSet;
};

let cachedFonts: Font[] | null = null;
let cachedFontUpdatedAt: string | null = null;

let cachedColorSet: CMYKColorSet | null = null;
let cachedColorUpdatedAt: string | null = null;

/**
 * `/code/font-info` API에서 폰트 목록을 로드한다.
 * meta `updatedAt`이 이전 캐시와 동일하면 폰트 바이너리 재다운로드를 건너뛴다.
 *
 * @returns FontLoader용 `Font[]`
 * @throws API 요청 실패/빈 응답 시 전파된다
 */
const fetchFontsViaApi = async (): Promise<Font[]> => {
  const meta = await fetchApi<FontMetaResponse>('/code/font-info/meta');
  if (!meta) {
    throw new Error('Failed to load font meta from API');
  }
  const metaUpdatedAt = meta.updatedAt instanceof Date
    ? meta.updatedAt.toISOString()
    : String(meta.updatedAt);
  if (cachedFonts && cachedFontUpdatedAt === metaUpdatedAt) {
    return cachedFonts;
  }
  const data = await fetchApi<FontInfoListResponse>(
    '/code/font-info?isUse=true&sortBy=sort&sortOrder=asc',
  );
  if (!data) {
    throw new Error('Failed to load font data from API');
  }
  const fonts = await toFonts(data.items);
  cachedFonts = fonts;
  cachedFontUpdatedAt = metaUpdatedAt;
  return fonts;
};

/**
 * `/code/color-info` API에서 색상 맵을 로드한다.
 * meta `updatedAt`이 이전 캐시와 동일하면 캐시를 재사용한다.
 *
 * @returns ColorRegistry용 `CMYKColorSet`
 * @throws API 요청 실패/빈 응답 시 전파된다
 */
const fetchColorsViaApi = async (): Promise<CMYKColorSet> => {
  const meta = await fetchApi<ColorMetaResponse>('/code/color-info/meta');
  if (!meta) {
    throw new Error('Failed to load color meta from API');
  }
  const metaUpdatedAt = meta.updatedAt instanceof Date
    ? meta.updatedAt.toISOString()
    : String(meta.updatedAt);
  if (cachedColorSet && cachedColorUpdatedAt === metaUpdatedAt) {
    return cachedColorSet;
  }
  const data = await fetchApi<ColorInfoListResponse>(
    '/code/color-info?isUse=true&sortBy=sort&sortOrder=asc',
  );
  if (!data) {
    throw new Error('Failed to load color data from API');
  }
  const colorSet = toColorSet(data.items);
  cachedColorSet = colorSet;
  cachedColorUpdatedAt = metaUpdatedAt;
  return colorSet;
};

/**
 * 병합 결과 문서의 오버셋(넘침) 리포트를 계산한다.
 *
 * 호스트가 소유한 실제 폰트(`fetchFontsViaApi` — base64Data 포함)를 엔진 폰트 로더에
 * 주입해 정확한 문자 폭으로 조판한 뒤 `detectOversetText`로 넘침 프레임을 집계한다.
 * 색상은 문서 자체 `colors`를 사용한다(오버셋은 문자 폭·줄바꿈에만 의존).
 *
 * @param doc - 병합 결과 `DocumentData`
 * @returns 넘침 프레임 리포트
 * @throws 폰트 API 요청 실패 시
 */
export const computeOversetReport = async (doc: DocumentData): Promise<OversetTextReport> => {
  const fonts = await fetchFontsViaApi();
  const fontLoader = FontLoaderEngineImpl.create();
  await fontLoader.init(fonts);
  const colorRegistry = ColorRegistryEngineImpl.create();
  colorRegistry.init(doc.colors ?? {});
  return detectOversetText(doc, fontLoader, colorRegistry);
};

/**
 * Register custom loaders for `FontLoader` and `ColorRegistry` that fetch
 * data from the `/code/font-info` and `/code/color-info` API endpoints
 * instead of the default static JSON files.
 *
 * 각 로더는 `/code/font-info/meta`, `/code/color-info/meta`에서 `updatedAt`을
 * 먼저 조회하고, 이전 캐시와 동일하면 캐시된 데이터를 재사용하여 폰트 바이너리
 * 재다운로드와 FontFace 재생성을 건너뛴다.
 *
 * Must be called once at app startup, before any `init()` call.
 * Subsequent calls overwrite the previously registered loaders.
 * (dev-playground는 {@link registerDevResourceFallbacks}로 폴백 로더를 덮어쓴다.)
 *
 * @returns void
 * @throws Never throws directly — errors are propagated when `init()` is called.
 */
export const registerLayoutLoaders = (): void => {
  FontLoader.registerLoader(fetchFontsViaApi);
  ColorRegistry.registerLoader(fetchColorsViaApi);
  LayoutImageElement.urlLoader = imageUrlLoader;
  EditorResourceRegistry.register({
    loadFonts: async () => {
      const data = await fetchApi<FontInfoListResponse>('/code/font-info?isUse=true');
      return data ? data.items.map((f) => ({ name: f.name })) : [];
    },
    loadColors: async () => {
      const data = await fetchApi<ColorInfoListResponse>('/code/color-info?isUse=true');
      return data
        ? data.items.map((c) => ({
            name: c.name,
            cyan: c.cyan,
            magenta: c.magenta,
            yellow: c.yellow,
            black: c.black,
          }))
        : [];
    },
    loadStylePresets: async () => {
      const data = await fetchApi<TextStylePresetListResponse>('/code/text-style-preset?isUse=true');
      return data
        ? data.items.map((p) => ({
            uid: p.uid,
            name: p.name,
            styleType: p.styleType === 'CHARACTER' ? ('character' as const) : ('paragraph' as const),
            sort: p.sort,
            ...(p.data.basedOn !== undefined && { basedOn: p.data.basedOn }),
            ...(p.data.nextStyle !== undefined && { nextStyle: p.data.nextStyle }),
            textStyle: p.data.textStyle ?? {},
            paragraphStyle: p.data.paragraphStyle ?? {},
          }))
        : [];
    },
    loadUnitConfig: async () => {
      const result = await fetchApi<UnitInfoResponse>('/code/unit-info');
      return result
        ? {
            fontSize: result.fontSize,
            lineGap: result.lineGap,
            letterSpacing: result.letterSpacing,
          }
        : undefined;
    },
    loadAgentGuide: loadCtsAgentGuide,
    releaseImageCache: () => {
      releaseLayoutImageCache();
    },
  });
};

/** dev-playground 폴백 폰트 — 엔진 예제 데모 폰트(한글 명조, dev 서버 미들웨어가 serve). */
const DEV_FALLBACK_FONT_URL = `${import.meta.env.BASE_URL}dev-assets/fonts/KMIBMyoungjo.ttf`;

/**
 * dev-playground 폴백 폰트 패밀리. 엔진 기본 `fontFamily`('')는 등록된 첫 폰트로
 * 폴백되므로 픽스처와 이름이 일치할 필요가 없다.
 */
const DEV_FALLBACK_FONT_FAMILY = 'KMIBMyoungjo';

/** dev-playground 폴백 색상 — 엔진 예제 color.json(black/white) + 픽스처 대소문자 변형. */
const DEV_FALLBACK_COLOR_SET: CMYKColorSet = {
  black: { c: 0, m: 0, y: 0, k: 255 },
  white: { c: 0, m: 0, y: 0, k: 0 },
  BLACK: { c: 0, m: 0, y: 0, k: 255 },
  WHITE: { c: 0, m: 0, y: 0, k: 0 },
};

/**
 * dev-playground 전용 자원 폴백 로더를 등록한다.
 *
 * API 우선(실동작과 동일한 {@link fetchFontsViaApi}/{@link fetchColorsViaApi}) —
 * 인증/백엔드 부재로 실패하면 정적 폴백으로 내려앉는다: 색상은 인라인 CMYK 세트,
 * 글꼴은 dev 서버 미들웨어(`vite.config.ts` `serveDevFontAssets`)가 serve하는
 * 엔진 예제 폰트. `registerLayoutLoaders()`가 등록한 로더를 덮어쓰며,
 * dev-playground 라우트 청크 적재 시점(DEV 게이트)에만 호출된다 — 다른 화면과
 * 프로덕션 빌드에는 영향이 없다.
 *
 * @returns void
 * @throws 없음 — 폴백 fetch마저 실패하면 init() 호출 시점에 전파된다
 *
 * @example
 * ```ts
 * // routes/dev-playground.tsx 모듈 스코프
 * if (import.meta.env.DEV) registerDevResourceFallbacks();
 * ```
 */
export const registerDevResourceFallbacks = (): void => {
  FontLoader.registerLoader(async (): Promise<Font[]> => {
    try {
      return await fetchFontsViaApi();
    } catch {
      const response = await fetch(DEV_FALLBACK_FONT_URL);
      if (!response.ok) {
        throw new Error(`dev font fallback failed: ${response.status}`);
      }
      const base64Data = arrayBufferToBase64(await response.arrayBuffer());
      return [{
        family: DEV_FALLBACK_FONT_FAMILY,
        ttfFilename: DEV_FALLBACK_FONT_URL,
        base64Data,
      }];
    }
  });
  ColorRegistry.registerLoader(async (): Promise<CMYKColorSet> => {
    try {
      return await fetchColorsViaApi();
    } catch {
      return DEV_FALLBACK_COLOR_SET;
    }
  });
  EditorResourceRegistry.register({
    loadFonts: async () => {
      try {
        const data = await fetchApi<FontInfoListResponse>('/code/font-info?isUse=true');
        if (data && data.items.length > 0) return data.items.map((f) => ({ name: f.name }));
      } catch {
        // Fallback below
      }
      return [{ name: DEV_FALLBACK_FONT_FAMILY }];
    },
    loadColors: async () => {
      try {
        const data = await fetchApi<ColorInfoListResponse>('/code/color-info?isUse=true');
        if (data && data.items.length > 0) {
          return data.items.map((c) => ({
            name: c.name,
            cyan: c.cyan,
            magenta: c.magenta,
            yellow: c.yellow,
            black: c.black,
          }));
        }
      } catch {
        // Fallback below
      }
      return Object.entries(DEV_FALLBACK_COLOR_SET).map(([name, cmyk]) => ({
        name,
        cyan: cmyk.c,
        magenta: cmyk.m,
        yellow: cmyk.y,
        black: cmyk.k,
      }));
    },
  });
};
