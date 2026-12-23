import { describe, expect, it } from 'vitest';
import type { EditManager, PlaceGunItem } from 'layout-element/react';
import type { ArticleResponse, AssetResponse, AssetVersionResponse } from '@publix/dtp-dto';
import {
  addImageToPlaceGun,
  appendToPlaceGun,
  buildArticlePlaceGunItem,
  buildImagePlaceGunItem,
} from './place-gun-helpers';

/**
 * 기사 응답 fixture를 만든다.
 *
 * @param overrides - 기본값을 덮어쓸 필드
 * @returns 기사 응답
 */
const articleFixture = (overrides: Partial<ArticleResponse> = {}): ArticleResponse => ({
  uid: 'article-1',
  companyUid: 'company-1',
  titleUid: 'title-1',
  name: '표지 기사',
  body: '본문입니다.',
  version: 2,
  createdUserUid: null,
  updatedUserUid: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

/**
 * 자산 응답 fixture를 만든다.
 *
 * @param overrides - 기본값을 덮어쓸 필드
 * @returns 자산 응답
 */
const assetFixture = (overrides: Partial<AssetResponse> = {}): AssetResponse => ({
  uid: 'asset-1',
  companyUid: 'company-1',
  titleUid: null,
  name: '사진',
  mimeType: 'image/png',
  currentVersionNo: 2,
  tags: [],
  createdUserUid: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

/**
 * 자산 버전 응답 fixture를 만든다.
 *
 * @param overrides - 기본값을 덮어쓸 필드
 * @returns 자산 버전 응답
 */
const versionFixture = (overrides: Partial<AssetVersionResponse> = {}): AssetVersionResponse => ({
  uid: 'version-2',
  assetUid: 'asset-1',
  versionNo: 2,
  origStorageUid: 'orig-1',
  proxyStorageUid: 'proxy-1',
  skipPathExtraction: false,
  widthPx: 1920,
  heightPx: 1080,
  dpiX: 300,
  dpiY: 300,
  colorSpace: 'RGB',
  iccProfileName: null,
  bytes: 0n,
  sha256: 'sha-1',
  createdUserUid: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

/**
 * `placeGunItems`/`loadPlaceGun`만 구현한 최소 EditManager 목을 만든다.
 *
 * @param existing - 초기 장전 항목
 * @returns EditManager 목
 */
const createManager = (existing: PlaceGunItem[] = []): EditManager => {
  let items = [...existing];
  return {
    get placeGunItems(): PlaceGunItem[] {
      return items;
    },
    loadPlaceGun: (next: readonly PlaceGunItem[]): void => {
      items = [...next];
    },
  } as unknown as EditManager;
};

describe('place-gun-helpers', () => {
  it('maps an article onto a text place-gun item', () => {
    expect(buildArticlePlaceGunItem(articleFixture())).toEqual({
      contentType: 'text',
      subType: 'article',
      title: '표지 기사',
      sourceId: 'article-1',
      content: { uid: 'article-1', title: '표지 기사', body: '본문입니다.', byline: '' },
    });
  });

  it('coalesces a null article body to an empty string', () => {
    const item = buildArticlePlaceGunItem(articleFixture({ body: null }));
    expect(item.content).toMatchObject({ body: '' });
  });

  it('maps an asset version onto a dtp-asset image place-gun item', () => {
    expect(buildImagePlaceGunItem(assetFixture(), versionFixture())).toEqual({
      contentType: 'image',
      subType: 'image',
      title: '사진',
      sourceId: 'asset-1',
      content: {
        uid: 'asset-1',
        caption: '',
        url: 'dtp-asset/asset-1/2',
        width: 1920,
        height: 1080,
        dpi: 300,
      },
    });
  });

  it('falls back to the engine default dpi when the version has no dpiX', () => {
    const item = buildImagePlaceGunItem(assetFixture(), versionFixture({ dpiX: null }));
    expect(item.content).toMatchObject({ dpi: 72 });
  });

  it('appendToPlaceGun appends the item after the existing queue', () => {
    const existing = buildArticlePlaceGunItem(articleFixture());
    const manager = createManager([existing]);
    const imageItem = buildImagePlaceGunItem(assetFixture(), versionFixture());

    appendToPlaceGun(manager, imageItem);

    expect(manager.placeGunItems).toEqual([existing, imageItem]);
  });

  it('addImageToPlaceGun loads the built image item', () => {
    const manager = createManager();

    addImageToPlaceGun(manager, assetFixture(), versionFixture());

    expect(manager.placeGunItems).toEqual([buildImagePlaceGunItem(assetFixture(), versionFixture())]);
  });
});
