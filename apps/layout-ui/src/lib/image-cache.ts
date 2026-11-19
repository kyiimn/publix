import { fetchBlob } from '@publix/core';
import { LayoutImageElement, type URLLoader } from 'layout-element';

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

export const imageUrlLoader: URLLoader = async (url: string): Promise<string | null | undefined> => {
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
