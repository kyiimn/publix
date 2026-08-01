import type { EditManager } from 'layout-element/react';
import type { PlaceGunItem } from 'layout-element/react';
import type { ArticleResponse, ImageResponse, AdResponse } from '@paper-gen/dto';

/**
 * PlaceGun에 항목을 추가한다.
 *
 * @param manager - 항목을 장전할 EditManager 인스턴스
 * @param item - 장전할 PlaceGun 항목
 * @returns {void}
 */
const appendToPlaceGun = (manager: EditManager, item: PlaceGunItem): void => {
  const current = manager.placeGunItems;
  manager.loadPlaceGun([...current, item]);
};

/**
 * 기사를 PlaceGun에 추가한다.
 *
 * @param manager - 항목을 장전할 EditManager 인스턴스
 * @param article - 추가할 기사
 * @returns {void}
 * @example
 * ```tsx
 * const manager = useEditManagerContext();
 * if (manager) addArticleToPlaceGun(manager, article);
 * ```
 */
export const addArticleToPlaceGun = (manager: EditManager, article: ArticleResponse): void => {
  appendToPlaceGun(manager, {
    contentType: 'text',
    subType: 'article',
    title: article.title,
    sourceId: article.uid,
    content: {
      uid: article.uid,
      title: article.title,
      body: article.content,
    },
  });
};

/**
 * 이미지를 PlaceGun에 추가한다.
 *
 * @param manager - 항목을 장전할 EditManager 인스턴스
 * @param image - 추가할 이미지
 * @returns {void}
 * @example
 * ```tsx
 * const manager = useEditManagerContext();
 * if (manager) addImageToPlaceGun(manager, image);
 * ```
 */
export const addImageToPlaceGun = (manager: EditManager, image: ImageResponse): void => {
  appendToPlaceGun(manager, {
    contentType: 'image',
    subType: 'image',
    title: image.title,
    sourceId: image.uid,
    content: {
      uid: image.uid,
      caption: image.description ?? '',
      url: `IMAGE/${image.uid}`,
      width: image.width,
      height: image.height,
      dpi: image.resolution,
    },
  });
};

/**
 * 광고를 PlaceGun에 추가한다.
 *
 * @param manager - 항목을 장전할 EditManager 인스턴스
 * @param ad - 추가할 광고
 * @returns {void}
 * @example
 * ```tsx
 * const manager = useEditManagerContext();
 * if (manager) addAdToPlaceGun(manager, ad);
 * ```
 */
export const addAdToPlaceGun = (manager: EditManager, ad: AdResponse): void => {
  appendToPlaceGun(manager, {
    contentType: 'image',
    subType: 'ad',
    title: ad.title,
    sourceId: ad.uid,
    content: {
      uid: ad.uid,
      caption: ad.description ?? '',
      url: `AD/${ad.uid}`,
      width: ad.width,
      height: ad.height,
      dpi: ad.resolution,
    },
  });
};