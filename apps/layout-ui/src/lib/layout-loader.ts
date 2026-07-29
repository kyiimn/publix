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
import type { FontInfoListResponse, ColorInfoListResponse } from '@paper-gen/dto';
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

/**
 * Register custom loaders for `FontLoader` and `ColorRegistry` that fetch
 * data from the `/code/font-info` and `/code/color-info` API endpoints
 * instead of the default static JSON files.
 *
 * Must be called once at app startup, before any `init()` call.
 * Subsequent calls overwrite the previously registered loaders.
 *
 * @throws Never throws directly — errors are propagated when `init()` is called.
 */
export const registerLayoutLoaders = (): void => {
  FontLoader.registerLoader(async (): Promise<Font[]> => {
    const data = await fetchApi<FontInfoListResponse>(
      '/code/font-info?isUse=true&sortBy=sort&sortOrder=asc',
    );
    if (!data) {
      throw new Error('Failed to load font data from API');
    }
    return toFonts(data.items);
  });

  ColorRegistry.registerLoader(async (): Promise<CMYKColorSet> => {
    const data = await fetchApi<ColorInfoListResponse>(
      '/code/color-info?isUse=true&sortBy=sort&sortOrder=asc',
    );
    if (!data) {
      throw new Error('Failed to load color data from API');
    }
    return toColorSet(data.items);
  });

  const imageUrlLoader: URLLoader = async (url: string): Promise<string | null | undefined> => {
    if (url.startsWith('IMAGE/')) {
      const uid = url.slice('IMAGE/'.length);
      const buffer = await fetchBlob(`/storage/image/${uid}?variant=work`);
      const blob = new Blob([buffer]);
      return URL.createObjectURL(blob);
    }
    if (url.startsWith('AD/')) {
      const uid = url.slice('AD/'.length);
      const buffer = await fetchBlob(`/storage/ad/${uid}?variant=work`);
      const blob = new Blob([buffer]);
      return URL.createObjectURL(blob);
    }
    return url;
  };

  LayoutImageElement.urlLoader = imageUrlLoader;
};