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

import { FontLoader, ColorRegistry, LayoutImageElement } from 'layout-element';
import type { Font, CMYKColorSet, URLLoader } from 'layout-element';
import type {
  FontInfoListResponse,
  ColorInfoListResponse,
  FontMetaResponse,
  ColorMetaResponse,
} from '@paper-gen/dto';
import { fetchApi, fetchBlob, arrayBufferToBase64 } from '@/lib/api';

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
        weight: 400,
        style: 'normal' as const,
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
 *
 * @throws Never throws directly — errors are propagated when `init()` is called.
 */
export const registerLayoutLoaders = (): void => {
  FontLoader.registerLoader(async (): Promise<Font[]> => {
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
  });

  ColorRegistry.registerLoader(async (): Promise<CMYKColorSet> => {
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
  });

  LayoutImageElement.urlLoader = imageUrlLoader;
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