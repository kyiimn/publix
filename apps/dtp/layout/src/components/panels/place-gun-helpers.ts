import { DEFAULT_IMAGE_DPI, type EditManager, type PlaceGunItem } from 'layout-element/react';
import type { ArticleResponse, AssetResponse, AssetVersionResponse } from '@publix/dtp-dto';

/**
 * PlaceGun에 항목을 추가한다.
 *
 * @param manager - 항목을 장전할 EditManager 인스턴스
 * @param item - 장전할 PlaceGun 항목
 * @returns {void}
 * @throws 없음
 */
export const appendToPlaceGun = (manager: EditManager, item: PlaceGunItem): void => {
  const current = manager.placeGunItems;
  manager.loadPlaceGun([...current, item]);
};

/**
 * 기사 응답을 PlaceGun 항목으로 변환한다 (순수 함수 — 큐 적재 없음).
 *
 * 사람이 사이드바에서 장전하는 경로와 에이전트가 UID로 배치하는 경로가
 * 동일한 항목을 만들도록 매핑 규칙을 한 곳에 둔다.
 * DTP 기사는 별도 기자명(byline)이 없어 빈 문자열로 채운다.
 *
 * @param article - 기사 응답
 * @returns PlaceGun 항목
 * @throws 없음
 * @example
 * ```ts
 * const item = buildArticlePlaceGunItem(article);
 * manager.placeGunItem('frame-body', item);
 * ```
 */
export const buildArticlePlaceGunItem = (article: ArticleResponse): PlaceGunItem => ({
  contentType: 'text',
  subType: 'article',
  title: article.name,
  sourceId: article.uid,
  content: {
    uid: article.uid,
    title: article.name,
    body: article.body ?? '',
    byline: '',
  },
});

/**
 * 자산(이미지) 응답과 배치할 버전을 PlaceGun 항목으로 변환한다 (순수 함수).
 *
 * URL은 프록시 규칙 `dtp-asset/{assetUid}/{versionNo}`를 따른다.
 * DPI가 없는 버전(`dpiX` null)은 엔진 기본값 {@link DEFAULT_IMAGE_DPI}로 채운다.
 *
 * @param asset - 자산 응답
 * @param version - 배치할 자산 버전
 * @returns PlaceGun 항목
 * @throws 없음
 * @example
 * ```ts
 * const item = buildImagePlaceGunItem(asset, version);
 * manager.placeGunItem('frame-image', item);
 * ```
 */
export const buildImagePlaceGunItem = (
  asset: AssetResponse,
  version: AssetVersionResponse,
): PlaceGunItem => ({
  contentType: 'image',
  subType: 'image',
  title: asset.name,
  sourceId: asset.uid,
  content: {
    uid: asset.uid,
    caption: '',
    url: `dtp-asset/${asset.uid}/${version.versionNo}`,
    width: version.widthPx,
    height: version.heightPx,
    dpi: version.dpiX ?? DEFAULT_IMAGE_DPI,
  },
});

/**
 * 기사를 PlaceGun에 추가한다.
 *
 * @param manager - 항목을 장전할 EditManager 인스턴스
 * @param article - 추가할 기사
 * @returns {void}
 * @throws 없음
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
 * 자산(이미지)을 PlaceGun에 추가한다.
 *
 * @param manager - 항목을 장전할 EditManager 인스턴스
 * @param asset - 추가할 자산
 * @param version - 배치할 자산 버전
 * @returns {void}
 * @throws 없음
 * @example
 * ```tsx
 * const manager = useEditManagerContext();
 * if (manager) addImageToPlaceGun(manager, asset, version);
 * ```
 */
export const addImageToPlaceGun = (
  manager: EditManager,
  asset: AssetResponse,
  version: AssetVersionResponse,
): void => {
  appendToPlaceGun(manager, buildImagePlaceGunItem(asset, version));
};
