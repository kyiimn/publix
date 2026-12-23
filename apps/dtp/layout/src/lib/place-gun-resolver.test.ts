import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlaceGunPlaceOp } from '@publix/dto';
import type {
  ArticleResponse,
  AssetResponse,
  AssetVersionListResponse,
  AssetVersionResponse,
} from '@publix/dtp-dto';

const { fetchApi } = vi.hoisted(() => ({ fetchApi: vi.fn() }));

vi.mock('@publix/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@publix/core')>();
  return { ...actual, fetchApi };
});

const { resolvePlaceGunItem } = await import('./place-gun-resolver');
const { ApiError, ErrorCode } = await import('@publix/core');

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
  name: '제목',
  body: '본문',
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
 * 배치 op fixture를 만든다.
 *
 * @param overrides - 기본값을 덮어쓸 필드
 * @returns 배치 op
 */
const placeOp = (overrides: Partial<PlaceGunPlaceOp> = {}): PlaceGunPlaceOp => ({
  op: 'placeGun.place',
  targetFrameId: 'frame-body',
  sourceKind: 'article',
  sourceUid: 'article-1',
  ...overrides,
});

beforeEach(() => {
  fetchApi.mockReset();
});

describe('resolvePlaceGunItem', () => {
  it('fetches an article and builds the article place-gun item', async () => {
    fetchApi.mockResolvedValue(articleFixture());

    const item = await resolvePlaceGunItem(placeOp());

    expect(fetchApi).toHaveBeenCalledWith('/articles/article-1');
    expect(item).toEqual({
      contentType: 'text',
      subType: 'article',
      title: '제목',
      sourceId: 'article-1',
      content: { uid: 'article-1', title: '제목', body: '본문', byline: '' },
    });
  });

  it('resolves an asset and its current version into an image place-gun item', async () => {
    fetchApi
      .mockResolvedValueOnce(assetFixture())
      .mockResolvedValueOnce({
        items: [versionFixture({ versionNo: 1 }), versionFixture()],
        total: 2,
      } satisfies AssetVersionListResponse);

    const item = await resolvePlaceGunItem(placeOp({ sourceKind: 'image', sourceUid: 'asset-1' }));

    expect(fetchApi).toHaveBeenCalledWith('/assets/asset-1');
    expect(fetchApi).toHaveBeenCalledWith('/assets/asset-1/versions');
    expect(item).toEqual({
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

  it('translates a 404 fetch failure into NOT_FOUND', async () => {
    fetchApi.mockRejectedValue(new ApiError(404, 'Not found', {}, ErrorCode.NOT_FOUND));

    await expect(resolvePlaceGunItem(placeOp())).rejects.toMatchObject({
      name: 'PlaceGunSourceError',
      code: ErrorCode.NOT_FOUND,
    });
  });

  it('treats an empty 204 body as NOT_FOUND', async () => {
    fetchApi.mockResolvedValue(undefined);

    await expect(resolvePlaceGunItem(placeOp())).rejects.toMatchObject({
      code: ErrorCode.NOT_FOUND,
    });
  });

  it('treats a missing version list as NOT_FOUND', async () => {
    fetchApi.mockResolvedValueOnce(assetFixture()).mockResolvedValueOnce(undefined);

    await expect(
      resolvePlaceGunItem(placeOp({ sourceKind: 'image', sourceUid: 'asset-1' })),
    ).rejects.toMatchObject({
      code: ErrorCode.NOT_FOUND,
    });
  });

  it('translates a non-404 fetch failure into INTERNAL_ERROR', async () => {
    fetchApi.mockRejectedValue(new ApiError(500, 'Boom', {}, ErrorCode.INTERNAL_ERROR));

    await expect(resolvePlaceGunItem(placeOp())).rejects.toMatchObject({
      name: 'PlaceGunSourceError',
      code: ErrorCode.INTERNAL_ERROR,
    });
  });
});
