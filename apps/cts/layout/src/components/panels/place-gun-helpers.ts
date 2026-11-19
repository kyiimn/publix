import type { EditManager, PlaceGunItem, FrameData as LayoutFrameData } from 'layout-element/react';
import type { ArticleResponse, ImageResponse, AdResponse, PagePatternResponse } from '@publix/cts-dto';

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
 * 기사 응답을 PlaceGun 항목으로 변환한다 (순수 함수 — 큐 적재 없음).
 *
 * 사람이 사이드바에서 장전하는 경로와 에이전트가 UID로 배치하는 경로가
 * 동일한 항목을 만들도록 매핑 규칙을 한 곳에 둔다.
 *
 * @param article - 기사 응답
 * @returns PlaceGun 항목
 * @example
 * ```ts
 * const item = buildArticlePlaceGunItem(article);
 * manager.placeGunItem('frame-body', item);
 * ```
 */
export const buildArticlePlaceGunItem = (article: ArticleResponse): PlaceGunItem => ({
  contentType: 'text',
  subType: 'article',
  title: article.title,
  sourceId: article.uid,
  content: {
    uid: article.uid,
    title: article.title,
    body: article.content,
    byline: article.byline ?? '',
  },
});

/**
 * 이미지 응답을 PlaceGun 항목으로 변환한다 (순수 함수).
 *
 * @param image - 이미지 응답
 * @returns PlaceGun 항목 (URL은 기존 규칙 `IMAGE/{uid}`)
 * @example
 * ```ts
 * const item = buildImagePlaceGunItem(image);
 * manager.placeGunItem('frame-image', item);
 * ```
 */
export const buildImagePlaceGunItem = (image: ImageResponse): PlaceGunItem => ({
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
  appendToPlaceGun(manager, buildArticlePlaceGunItem(article));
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
  appendToPlaceGun(manager, buildImagePlaceGunItem(image));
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

/**
 * 요소 패턴을 PlaceGun에 추가한다.
 *
 * @param manager - 항목을 장전할 EditManager 인스턴스
 * @param pattern - 패턴 응답 (pageData에 FrameData 포함)
 * @returns {void}
 * @example
 * ```tsx
 * const manager = useEditManagerContext();
 * if (manager) addElementPatternToPlaceGun(manager, pattern);
 * ```
 */
export const addElementPatternToPlaceGun = (manager: EditManager, pattern: PagePatternResponse): void => {
  appendToPlaceGun(manager, {
    contentType: 'element',
    subType: 'element',
    title: pattern.title,
    sourceId: pattern.uid,
    content: {
      uid: pattern.uid,
      frameData: pattern.pageData as unknown as LayoutFrameData,
      position: pattern.position ?? 'static',
    },
  });
};

/**
 * 스타일 패턴을 PlaceGun에 추가한다.
 *
 * @param manager - 항목을 장전할 EditManager 인스턴스
 * @param pattern - 패턴 응답 (pageData에 textStyle/paragraphStyle 포함)
 * @returns {void}
 * @example
 * ```tsx
 * const manager = useEditManagerContext();
 * if (manager) addStylePatternToPlaceGun(manager, pattern);
 * ```
 */
export const addStylePatternToPlaceGun = (manager: EditManager, pattern: PagePatternResponse): void => {
  const data = pattern.pageData as { textStyle?: Record<string, unknown>; paragraphStyle?: Record<string, unknown> } | undefined;
  appendToPlaceGun(manager, {
    contentType: 'style',
    subType: 'style',
    title: pattern.title,
    sourceId: pattern.uid,
    content: {
      uid: pattern.uid,
      textStyle: (data?.textStyle ?? {}) as Record<string, unknown>,
      paragraphStyle: (data?.paragraphStyle ?? {}) as Record<string, unknown>,
    },
  });
};