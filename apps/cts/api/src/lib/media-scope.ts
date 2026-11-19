/**
 * Shared media-scoped include + flatten helper.
 *
 * 매체(media) 하위 엔티티의 Prisma `include`와 응답 평탄화 로직은
 * ad-region·edition·holiday·page-struct·page·region·section·ad-info·
 * text-style-preset 서비스가 동일한 형태로 사용한다.
 *
 * @example
 * ```typescript
 * import { MEDIA_SCOPE_INCLUDE, formatMediaScoped } from "@/lib/media-scope";
 *
 * const rows = await prisma.region.findMany({ include: MEDIA_SCOPE_INCLUDE });
 * const items = rows.map(formatRegion);
 * ```
 */

/** 매체 + 업체 정보를 포함하는 공용 Prisma include. */
export const MEDIA_SCOPE_INCLUDE = {
  media: { select: { companyUid: true, name: true, company: { select: { name: true } } } },
} as const;

/**
 * Prisma 조회 결과를 API 응답 형태로 변환한다.
 * `media` 관계를 펼쳐서 `companyUid`, `companyName`, `mediaName`을 최상위에 추가한다.
 *
 * @param row - Prisma 조회 결과 (media 관계 포함)
 * @returns `media`를 제거하고 company/media 정보를 평탄화한 응답 객체
 * @throws 이 함수는 예외를 발생시키지 않습니다.
 */
export const formatMediaScoped = (
  row: { media: { companyUid: string; name: string; company: { name: string } }; [k: string]: unknown },
): Record<string, unknown> => {
  const { media, ...rest } = row;
  return { ...rest, companyUid: media.companyUid, companyName: media.company.name, mediaName: media.name };
};