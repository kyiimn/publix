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
  type URLLoader,
} from 'layout-element';
import type {
  FontInfoListResponse,
  ColorInfoListResponse,
  FontMetaResponse,
  ColorMetaResponse,
} from '@publix/dto';
import { fetchApi, fetchBlob, arrayBufferToBase64 } from '@publix/core';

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
};

const imageUrlCache = new Map<string, string>();

const resolveImageUrl = async (prefix: string, url: string): Promise<string> => {
  const cached = imageUrlCache.get(url);
  if (cached) return cached;
  const uid = url.slice(prefix.length);
  const buffer = await fetchBlob(`/storage/image/${uid}?variant=work`);
  const blob = new Blob([buffer]);
  const blobUrl = URL.createObjectURL(blob);
  imageUrlCache.set(url, blobUrl);
  return blobUrl;
};

const resolveAdUrl = async (prefix: string, url: string): Promise<string> => {
  const cached = imageUrlCache.get(url);
  if (cached) return cached;
  const uid = url.slice(prefix.length);
  const buffer = await fetchBlob(`/storage/ad/${uid}?variant=work`);
  const blob = new Blob([buffer]);
  const blobUrl = URL.createObjectURL(blob);
  imageUrlCache.set(url, blobUrl);
  return blobUrl;
};

const imageUrlLoader: URLLoader = async (url: string): Promise<string | null | undefined> => {
  if (url.startsWith('IMAGE/')) {
    return resolveImageUrl('IMAGE/', url);
  }
  if (url.startsWith('AD/')) {
    return resolveAdUrl('AD/', url);
  }
  return url;
};

/**
 * Release all cached blob URLs and clear the image URL cache.
 *
 * Call this when the LayoutEditor unmounts or the app session ends
 * to free memory held by `URL.createObjectURL` blobs.
 * After calling this, subsequent image loads will re-fetch from the server.
 */
export const releaseLayoutImageCache = (): void => {
  for (const blobUrl of imageUrlCache.values()) {
    URL.revokeObjectURL(blobUrl);
  }
  imageUrlCache.clear();
};

/**
 * 특정 이미지의 캐시된 blob URL을 무효화한다.
 *
 * 이미지 콘텐츠가 서버에서 갱신되었을 때(예: skipPathExtraction 변경으로
 * work PNG가 재생성됨) 호출한다. 이후 해당 `IMAGE/{uid}`를 다시 로드하면
 * 서버에서 새 콘텐츠를 fetch한다.
 *
 * @param uid - 무효화할 이미지의 uid.
 * @returns void
 */
export const invalidateImageCache = (uid: string): void => {
  const key = `IMAGE/${uid}`;
  const blobUrl = imageUrlCache.get(key);
  if (blobUrl !== undefined) {
    URL.revokeObjectURL(blobUrl);
    imageUrlCache.delete(key);
  }
};

/**
 * 특정 uid의 이미지를 화면에서 즉시 재로드한다.
 *
 * blob URL 캐시를 무효화한 뒤, DOM에 배치된 `x-layout-image` 중
 * `url === IMAGE/{uid}`인 요소의 `reloadImage()`를 호출해 서버의 새
 * 콘텐츠를 다시 로드·렌더한다. 열려 있는 지면에 즉시 반영할 때 사용한다.
 *
 * @param uid - 재로드할 이미지의 uid.
 * @returns void — 이미지 로드는 비동기로 진행된다.
 */
export const reloadImageByUid = (uid: string): void => {
  invalidateImageCache(uid);
  const targetUrl = `IMAGE/${uid}`;
  const images = document.querySelectorAll<LayoutImageElement>('x-layout-image');
  for (const image of images) {
    if (image.url === targetUrl) image.reloadImage();
  }
};