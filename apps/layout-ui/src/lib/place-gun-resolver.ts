import { ApiError, ErrorCode, fetchApi } from '@publix/core';
import type {
  ArticleResponse,
  ExpectedConditions,
  ImageResponse,
  PlaceGunPlaceOp,
} from '@publix/dto';
import type { PlaceGunItem } from 'layout-element/react';
import {
  buildArticlePlaceGunItem,
  buildImagePlaceGunItem,
} from '@/components/editor/place-gun-helpers';

/**
 * `resolvePlaceGunItem` 실패를 `res` 프레임(code/message/details)으로 전달하기 위한 오류.
 *
 * mutation 이전(콘텐츠 fetch·조건 검증)에서만 발생하며, 호출자는 이 오류를
 * `ok: false` 응답으로 변환한다.
 */
export class PlaceGunSourceError extends Error {
  constructor(
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
    this.name = 'PlaceGunSourceError';
  }
}

/**
 * 204(빈 응답)를 404로 취급하는 소스 오류를 만든다.
 *
 * @param op - 실패한 배치 op
 * @returns NOT_FOUND 소스 오류
 */
const notFound = (op: PlaceGunPlaceOp): PlaceGunSourceError =>
  new PlaceGunSourceError(ErrorCode.NOT_FOUND, 'Content not found', {
    sourceKind: op.sourceKind,
    sourceUid: op.sourceUid,
  });

/**
 * `placeGun.place` op의 sourceUid로 기사/이미지를 fetch해 PlaceGun 항목을 만든다.
 *
 * 회사 격리는 이 fetch(사람 인증)가 최종 강제한다 (원칙 3). fetch 실패나 조건
 * 불일치는 mutation 전에 {@link PlaceGunSourceError}로 변환된다.
 *
 * @param op - `placeGun.place` op (sourceKind/sourceUid/expectedConditions/enforceConditions)
 * @returns 완성된 PlaceGun 항목
 * @throws {PlaceGunSourceError} NOT_FOUND / CONTENT_CONDITION_MISMATCH / INTERNAL_ERROR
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
      const article = await fetchApi<ArticleResponse>(`/desk/article/${op.sourceUid}`);
      if (article === undefined) {
        throw notFound(op);
      }
      assertPlacementConditions(article, op);
      return buildArticlePlaceGunItem(article);
    }
    const image = await fetchApi<ImageResponse>(`/desk/image/${op.sourceUid}`);
    if (image === undefined) {
      throw notFound(op);
    }
    assertPlacementConditions(image, op);
    return buildImagePlaceGunItem(image);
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

/**
 * fetch한 레코드가 지면 조건과 일치하는지 검증한다.
 *
 * 고정(`isFixed`) 레코드는 고정 풀에서 쓰이므로 `mediaUid` 일치만 확인한다
 * (사이드바 fixed 모드와 동일).
 *
 * @param record - fetch한 기사/이미지 응답
 * @param op - `placeGun.place` op
 * @returns 없음
 * @throws {PlaceGunSourceError} CONTENT_CONDITION_MISMATCH — 조건 불일치
 */
const assertPlacementConditions = (
  record: ArticleResponse | ImageResponse,
  op: PlaceGunPlaceOp,
): void => {
  if (!(op.enforceConditions ?? true) || op.expectedConditions === undefined) return;
  const expected: ExpectedConditions = op.expectedConditions;

  const mismatched: string[] = [];
  if (record.mediaUid !== expected.mediaUid) mismatched.push('mediaUid');
  if (!record.isFixed) {
    if (record.pubDate !== expected.pubDate) mismatched.push('pubDate');
    if (record.editionUid !== expected.editionUid) mismatched.push('editionUid');
    if (record.sectionUid !== expected.sectionUid) mismatched.push('sectionUid');
    if (expected.regionUid !== null && record.regionUid !== expected.regionUid) {
      mismatched.push('regionUid');
    }
    if (record.page !== expected.pageNumber) mismatched.push('page');
  }
  if (mismatched.length === 0) return;

  throw new PlaceGunSourceError(
    ErrorCode.CONTENT_CONDITION_MISMATCH,
    `Content conditions do not match the layout: ${mismatched.join(', ')}`,
    {
      expected,
      actual: {
        mediaUid: record.mediaUid,
        pubDate: record.pubDate,
        editionUid: record.editionUid,
        sectionUid: record.sectionUid,
        regionUid: record.regionUid,
        page: record.page,
        isFixed: record.isFixed,
      },
    },
  );
};
