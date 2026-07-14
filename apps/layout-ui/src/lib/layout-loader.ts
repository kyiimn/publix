/**
 * Custom loader registration for layout-element's FontLoader and ColorRegistry.
 *
 * Replaces the default `fetch('fonts.json')` / `fetch('color.json')` with
 * API calls to `/code/font-info` and `/code/color-info`, then transforms
 * the API response shapes into the types that layout-element expects.
 *
 * Call `registerLayoutLoaders()` once at app startup, before any
 * `FontLoader.getInstance().init()` or `ColorRegistry.getInstance().init()`.
 *
 * @module layout-loader
 */

import { FontLoader, ColorRegistry } from 'layout-element';
import type { Font, CMYKColorSet } from 'layout-element';
import type { FontInfoListResponse, ColorInfoListResponse } from '@paper-gen/dto';
import { fetchApi } from '@/lib/api';

/** Lazily read so vi.stubEnv can override at test time. */
const getApiOrigin = (): string => process.env.VITE_API_ORIGIN ?? '';

/**
 * Transform API `FontInfoResponse[]` into layout-element's `Font[]`.
 *
 * Each font info record maps to a `Font` whose `ttfFilename` points to
 * the storage endpoint that serves the raw TTF file.
 *
 * @param items - Font info items from `/code/font-info`
 * @returns Array of `Font` objects for `FontLoader`
 *
 * @example
 * ```ts
 * const fonts = toFonts(fontInfoItems);
 * // [{ family: "Noto Sans KR", weight: 400, style: "normal", ttfFilename: "/storage/font/abc123" }]
 * ```
 */
const toFonts = (items: FontInfoListResponse['items']): Font[] =>
  items.map((f) => ({
    family: f.name,
    weight: 400,
    style: 'normal' as const,
    ttfFilename: `${getApiOrigin()}/storage/font/${f.uid}`,
  }));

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
};