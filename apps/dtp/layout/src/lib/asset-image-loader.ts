import { fetchBlob } from '@publix/core';
import type { URLLoader } from 'layout-element';

const ASSET_URL_PATTERN = /^dtp-asset\/([^/]+)\/(\d+)$/;
const blobUrlCache = new Map<string, string>();
const inFlightLoads = new Map<string, Promise<string>>();
let cacheGeneration = 0;

const parseDtpAssetUrl = (
  url: string,
): { assetUid: string; versionNo: number } | null => {
  const match = ASSET_URL_PATTERN.exec(url);
  if (match === null) return null;
  const assetUid = match[1];
  const versionNoText = match[2];
  if (assetUid === undefined || versionNoText === undefined) return null;
  const versionNo = Number.parseInt(versionNoText, 10);
  if (!Number.isSafeInteger(versionNo) || versionNo < 1) return null;
  return { assetUid, versionNo };
};

/**
 * `dtp-asset/{assetUid}/{versionNo}` 이미지 URL을 프록시 blob URL로 해석한다.
 *
 * 동일 URL의 동시 요청은 단일 네트워크 호출로 병합하며, 캐시 해제 후 완료된
 * 오래된 응답은 즉시 revoke하여 메모리 누수를 방지한다.
 *
 * @param url - DocumentData의 이미지 URL
 * @returns blob URL (매칭되지 않으면 원본 URL)
 */
export const assetImageUrlLoader: URLLoader = async (
  url: string,
): Promise<string | null | undefined> => {
  const parsed = parseDtpAssetUrl(url);
  if (parsed === null) return url;
  const cached = blobUrlCache.get(url);
  if (cached !== undefined) return cached;

  const existing = inFlightLoads.get(url);
  if (existing !== undefined) return existing;

  const gen = cacheGeneration;
  const promise = fetchBlob(
    `/assets/${encodeURIComponent(parsed.assetUid)}/versions/${parsed.versionNo}/proxy`,
  )
    .then((buffer) => {
      const blobUrl = URL.createObjectURL(new Blob([buffer]));
      if (gen !== cacheGeneration) {
        URL.revokeObjectURL(blobUrl);
        return blobUrl;
      }
      const prev = blobUrlCache.get(url);
      if (prev !== undefined && prev !== blobUrl) {
        URL.revokeObjectURL(prev);
      }
      blobUrlCache.set(url, blobUrl);
      return blobUrl;
    })
    .finally(() => {
      if (inFlightLoads.get(url) === promise) {
        inFlightLoads.delete(url);
      }
    });

  inFlightLoads.set(url, promise);
  return promise;
};

/**
 * 모든 에셋 이미지 blob URL 캐시를 해제한다.
 */
export const releaseAssetImageCache = (): void => {
  cacheGeneration += 1;
  inFlightLoads.clear();
  for (const blobUrl of blobUrlCache.values()) {
    URL.revokeObjectURL(blobUrl);
  }
  blobUrlCache.clear();
};

/**
 * 특정 에셋 이미지 캐시를 무효화한다.
 *
 * @param assetUid - 에셋 UID
 * @param versionNo - 버전 번호(생략 시 같은 에셋 모든 버전)
 */
export const invalidateAssetImageCache = (assetUid: string, versionNo?: number): void => {
  for (const [key, blobUrl] of blobUrlCache) {
    const parsed = parseDtpAssetUrl(key);
    if (parsed === null || parsed.assetUid !== assetUid) continue;
    if (versionNo !== undefined && parsed.versionNo !== versionNo) continue;
    URL.revokeObjectURL(blobUrl);
    blobUrlCache.delete(key);
  }
};
