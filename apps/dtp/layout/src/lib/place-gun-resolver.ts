import { ApiError, ErrorCode, fetchApi } from '@publix/core';
import { PlaceGunSourceError } from '@publix/layout-editor';
import type { PlaceGunPlaceOp } from '@publix/dto';
import type { PlaceGunItem } from 'layout-element/react';
import type { ArticleResponse, AssetResponse, AssetVersionListResponse } from '@publix/dtp-dto';
import {
  buildArticlePlaceGunItem,
  buildImagePlaceGunItem,
} from '@/components/panels/place-gun-helpers';

/**
 * 204(빈 응답)나 버전 누락을 404로 취급하는 소스 오류를 만든다.
 *
 * @param op - 실패한 배치 op
 * @returns NOT_FOUND 소스 오류
 * @throws 없음
 */
const notFound = (op: PlaceGunPlaceOp): PlaceGunSourceError =>
  new PlaceGunSourceError(ErrorCode.NOT_FOUND, 'Content not found', {
    sourceKind: op.sourceKind,
    sourceUid: op.sourceUid,
  });

/**
 * `placeGun.place` op의 sourceUid로 기사/자산을 fetch해 PlaceGun 항목을 만든다.
 *
 * DTP는 지면/발행 조건(mediaUid/pubDate/editionUid/page)이 없어 조건 검증을 하지 않고,
 * 기사는 `/articles/:uid`, 자산은 `/assets/:uid` + `/assets/:uid/versions`에서
 * `currentVersionNo`에 해당하는 버전을 골라 변환한다.
 * fetch 실패는 mutation 전에 {@link PlaceGunSourceError}로 변환된다.
 *
 * @param op - `placeGun.place` op (sourceKind/sourceUid)
 * @returns 완성된 PlaceGun 항목
 * @throws {PlaceGunSourceError} NOT_FOUND / INTERNAL_ERROR
 * @example
 * ```ts
 * const item = await resolvePlaceGunItem({
 *   op: 'placeGun.place',
 *   targetFrameId: 'frame-body',
 *   sourceKind: 'article',
 *   sourceUid: 'article-123',
 * });
 * ```
 */
export const resolvePlaceGunItem = async (op: PlaceGunPlaceOp): Promise<PlaceGunItem> => {
  try {
    if (op.sourceKind === 'article') {
      const article = await fetchApi<ArticleResponse>(`/articles/${op.sourceUid}`);
      if (article === undefined) {
        throw notFound(op);
      }
      return buildArticlePlaceGunItem(article);
    }

    const asset = await fetchApi<AssetResponse>(`/assets/${op.sourceUid}`);
    if (asset === undefined) {
      throw notFound(op);
    }
    const versions = await fetchApi<AssetVersionListResponse>(`/assets/${op.sourceUid}/versions`);
    if (versions === undefined) {
      throw notFound(op);
    }
    const version = versions.items.find((item) => item.versionNo === asset.currentVersionNo);
    if (version === undefined) {
      throw notFound(op);
    }
    return buildImagePlaceGunItem(asset, version);
  } catch (error) {
    if (error instanceof PlaceGunSourceError) throw error;
    const status = error instanceof ApiError ? error.status : undefined;
    throw new PlaceGunSourceError(
      status === 404 ? ErrorCode.NOT_FOUND : ErrorCode.INTERNAL_ERROR,
      error instanceof Error ? error.message : 'Failed to fetch place gun source',
      { sourceKind: op.sourceKind, sourceUid: op.sourceUid },
    );
  }
};
