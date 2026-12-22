import {
  ColorRegistry,
  FontLoader,
  LayoutImageElement,
  type CMYKColorSet,
  type Font,
  type URLLoader,
} from 'layout-element';
import { EditorResourceRegistry } from '@publix/layout-editor';
import type { CompanyUnitConfig } from '@publix/layout-editor';
import type { ResourceBundleResponse } from '@publix/dtp-dto';
import {
  arrayBufferToBase64,
  cmykPercentToByte,
  createLogger,
  fetchApi,
  fetchBlob,
  getApiOrigin,
} from '@publix/core';

const logger = createLogger('LayoutLoader');

let activeTitleUid: string | null = null;
const bundleCache = new Map<string, Promise<ResourceBundleResponse>>();

const cacheKeyFor = (titleUid: string | null): string => titleUid ?? '__company__';

/**
 * Clears the cached resource bundle so the next `loadFonts`/`loadColors`/
 * `loadUnitConfig` call refetches `/resources` (used after admin resource edits).
 *
 * @returns Nothing.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * clearResourceBundleCache();
 * ```
 */
export const clearResourceBundleCache = (): void => {
  bundleCache.clear();
};

/**
 * 현재 편집 중인 titleUid를 기억해 `/resources?titleUid=` 요청에 사용한다.
 *
 * @param titleUid - 편집기에서 열린 Title UID (없으면 null)
 */
export const setLayoutResourceTitleUid = (titleUid: string | null): void => {
  if (activeTitleUid !== titleUid) {
    bundleCache.delete(cacheKeyFor(activeTitleUid));
    activeTitleUid = titleUid;
  }
};

export const LAYOUT_FONTS_REQUIRED_MESSAGE =
  '등록된 글꼴이 없어 편집 화면을 열 수 없습니다. 글꼴을 먼저 등록하세요.';

/**
 * 현재 제목 범위에서 편집에 사용할 수 있는 글꼴이 하나 이상 있는지 확인한다.
 *
 * @returns 사용 가능한 글꼴이 있으면 true, 없으면 false
 * @throws 리소스 번들 조회 실패 시 에러를 전파한다.
 */
export const hasLayoutFonts = async (): Promise<boolean> => {
  const bundle = await fetchBundle(activeTitleUid);
  return bundle.fonts.length > 0;
};

const fetchBundle = (titleUid: string | null = activeTitleUid): Promise<ResourceBundleResponse> => {
  const key = cacheKeyFor(titleUid);
  const existing = bundleCache.get(key);
  if (existing !== undefined) return existing;
  const endpoint =
    titleUid !== null ? `/resources?titleUid=${encodeURIComponent(titleUid)}` : '/resources';
  const promise = fetchApi<ResourceBundleResponse>(endpoint).then((bundle) => {
    if (bundle === undefined) throw new Error('Failed to load resources');
    return bundle;
  });
  bundleCache.set(key, promise);
  promise.catch(() => {
    if (bundleCache.get(key) === promise) {
      bundleCache.delete(key);
    }
  });
  return promise;
};

const fetchFontBase64 = async (uid: string): Promise<string> => {
  const buffer = await fetchBlob(`/resources/fonts/${encodeURIComponent(uid)}/file`);
  return arrayBufferToBase64(buffer);
};

const fetchFonts = async (): Promise<Font[]> => {
  const titleUid = activeTitleUid;
  const bundle = await fetchBundle(titleUid);
  const origin = getApiOrigin();
  const settled = await Promise.allSettled(
    bundle.fonts.map(async (font): Promise<Font> => ({
      family: font.name,
      ttfFilename: `${origin}/resources/fonts/${encodeURIComponent(font.uid)}/file`,
      base64Data: await fetchFontBase64(font.uid),
    })),
  );
  const loaded: Font[] = [];
  for (const [index, result] of settled.entries()) {
    if (result.status === 'fulfilled') {
      loaded.push(result.value);
    } else {
      const font = bundle.fonts[index];
      logger.warn('Failed to load font file; skipping', {
        fontUid: font?.uid,
        fontName: font?.name,
        error: result.reason,
      });
    }
  }
  return loaded;
};

export const fetchColors = async (): Promise<CMYKColorSet> => {
  const bundle = await fetchBundle(activeTitleUid);
  const colorSet: CMYKColorSet = {};
  for (const color of bundle.colors) {
    colorSet[color.name] = {
      c: cmykPercentToByte(color.c),
      m: cmykPercentToByte(color.m),
      y: cmykPercentToByte(color.y),
      k: cmykPercentToByte(color.k),
    };
  }
  return colorSet;
};

const toUnitConfig = (units: ResourceBundleResponse['units']): CompanyUnitConfig | undefined => {
  if (units === null) return undefined;
  return {
    fontSize: units.fontSize as CompanyUnitConfig['fontSize'],
    lineGap: units.lineGap as CompanyUnitConfig['lineGap'],
    letterSpacing: units.letterSpacing as CompanyUnitConfig['letterSpacing'],
  };
};

export type AssetImageUrlLoaderOptions = {
  imageUrlLoader: URLLoader;
  releaseImageCache: () => void;
};

/**
 * `FontLoader`·`ColorRegistry`·`LayoutImageElement`·`EditorResourceRegistry`에 DTP
 * API(`/resources`) 기반 로더를 등록한다.
 *
 * @param assetLoader - 이미지 URL 로더·캐시 해제 콜백
 */
export const registerLayoutLoaders = (assetLoader: AssetImageUrlLoaderOptions): void => {
  FontLoader.registerLoader(fetchFonts);
  ColorRegistry.registerLoader(fetchColors);
  LayoutImageElement.urlLoader = assetLoader.imageUrlLoader;
  EditorResourceRegistry.register({
    loadFonts: async () => {
      const bundle = await fetchBundle(activeTitleUid);
      return bundle.fonts.map((font) => ({ name: font.name }));
    },
    loadColors: async () => {
      const bundle = await fetchBundle(activeTitleUid);
      return bundle.colors.map((color) => ({
        name: color.name,
        cyan: cmykPercentToByte(color.c),
        magenta: cmykPercentToByte(color.m),
        yellow: cmykPercentToByte(color.y),
        black: cmykPercentToByte(color.k),
      }));
    },
    loadUnitConfig: async () => {
      const bundle = await fetchBundle(activeTitleUid);
      return toUnitConfig(bundle.units);
    },
    releaseImageCache: assetLoader.releaseImageCache,
  });
};
