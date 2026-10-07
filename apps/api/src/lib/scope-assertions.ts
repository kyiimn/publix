import { prisma } from "@publix/db";
import { ErrorCode } from "@publix/core";
import { HttpError } from "./http-error";

/**
 * Shared scope-assertion helpers that verify a child entity (media, edition,
 * ad-region, dept, ad-info, page-header, page-template, page-struct) belongs
 * to the caller's `companyUid` before the caller proceeds with a write or
 * cross-resource reference.
 *
 * Each helper performs a single Prisma `findUnique` with `select` on the
 * `companyUid`-bearing relation and throws `HttpError(403, ..., code)` on
 * mismatch. Callers pass the resolved `companyUid` (from `requireUser(req)` or
 * `requireScopeCompany(req)`) and the entity uid from the request body/params.
 *
 * @example
 * ```typescript
 * import { assertMediaOwnership } from "@/lib/scope-assertions";
 *
 * create = async (companyUid: string, dto: CreateAdInfoRequest) => {
 *   await assertMediaOwnership(companyUid, dto.mediaUid);
 *   return prisma.adInfo.create({ data: dto });
 * };
 * ```
 */

/**
 * 업체(companyUid)의 CompanyRole 한도(userLimit/mediaLimit/pageLimit)를 조회한다.
 * CompanyRole이 없는 업체는 각 한도를 0(무제한)으로 간주한다.
 *
 * @param companyUid - 한도를 조회할 업체 uid
 * @returns { userLimit, mediaLimit, pageLimit } 한도 값. 0은 무제한을 의미한다.
 */
export const getCompanyLimits = async (
  companyUid: string,
): Promise<{ userLimit: number; mediaLimit: number; pageLimit: number }> => {
  const role = await prisma.companyRole.findUnique({
    where: { companyUid },
    select: { userLimit: true, mediaLimit: true, pageLimit: true },
  });
  return {
    userLimit: role?.userLimit ?? 0,
    mediaLimit: role?.mediaLimit ?? 0,
    pageLimit: role?.pageLimit ?? 0,
  };
};

/**
 * Assert that `mediaUid` belongs to `companyUid`.
 *
 * @param companyUid - Caller's company uid (from JWT or URL scope)
 * @param mediaUid - Media uid to verify (from request body/params)
 * @throws {HttpError} 404 if media not found, 403 if media belongs to another company
 */
export const assertMediaOwnership = async (
  companyUid: string,
  mediaUid: string,
): Promise<void> => {
  const media = await prisma.mediaInfo.findUnique({
    where: { uid: mediaUid },
    select: { companyUid: true },
  });
  if (!media) {
    throw new HttpError(404, "Media not found", ErrorCode.NOT_FOUND);
  }
  if (media.companyUid !== companyUid) {
    throw new HttpError(403, "Media does not belong to your company", ErrorCode.MEDIA_SCOPE_MISMATCH);
  }
};

/**
 * Assert that `editionUid` belongs to a media that belongs to `companyUid`.
 *
 * @param companyUid - Caller's company uid
 * @param editionUid - Edition uid to verify
 * @throws {HttpError} 404 if edition not found, 403 if edition belongs to another company
 */
export const assertEditionOwnership = async (
  companyUid: string,
  editionUid: string,
): Promise<void> => {
  const edition = await prisma.editionInfo.findUnique({
    where: { uid: editionUid },
    select: { media: { select: { companyUid: true } } },
  });
  if (!edition) {
    throw new HttpError(404, "Edition not found", ErrorCode.NOT_FOUND);
  }
  if (edition.media.companyUid !== companyUid) {
    throw new HttpError(403, "Edition does not belong to your company", ErrorCode.EDITION_SCOPE_MISMATCH);
  }
};

/**
 * Assert that `adRegionUid` belongs to a media that belongs to `companyUid`.
 *
 * @param companyUid - Caller's company uid
 * @param adRegionUid - Ad region uid to verify
 * @throws {HttpError} 404 if ad region not found, 403 if ad region belongs to another company
 */
export const assertAdRegionOwnership = async (
  companyUid: string,
  adRegionUid: string,
): Promise<void> => {
  const adRegion = await prisma.adRegionInfo.findUnique({
    where: { uid: adRegionUid },
    select: { media: { select: { companyUid: true } } },
  });
  if (!adRegion) {
    throw new HttpError(404, "Ad region not found", ErrorCode.NOT_FOUND);
  }
  if (adRegion.media.companyUid !== companyUid) {
    throw new HttpError(403, "Ad region does not belong to your company", ErrorCode.AD_REGION_SCOPE_MISMATCH);
  }
};

/**
 * Assert that `deptUid` belongs to `companyUid`.
 *
 * @param companyUid - Caller's company uid
 * @param deptUid - Department uid to verify
 * @throws {HttpError} 404 if dept not found, 403 if dept belongs to another company
 */
export const assertDeptOwnership = async (
  companyUid: string,
  deptUid: string,
): Promise<void> => {
  const dept = await prisma.deptInfo.findUnique({
    where: { uid: deptUid },
    select: { companyUid: true },
  });
  if (!dept) {
    throw new HttpError(404, "Department not found", ErrorCode.NOT_FOUND);
  }
  if (dept.companyUid !== companyUid) {
    throw new HttpError(403, "Department does not belong to your company", ErrorCode.DEPT_SCOPE_MISMATCH);
  }
};

/**
 * Assert that `adInfoUid` belongs to a media that belongs to `companyUid`.
 *
 * @param companyUid - Caller's company uid
 * @param adInfoUid - Ad info uid to verify
 * @throws {HttpError} 404 if ad info not found, 403 if ad info belongs to another company
 */
export const assertAdInfoOwnership = async (
  companyUid: string,
  adInfoUid: string,
): Promise<void> => {
  const adInfo = await prisma.adInfo.findUnique({
    where: { uid: adInfoUid },
    select: { media: { select: { companyUid: true } } },
  });
  if (!adInfo) {
    throw new HttpError(404, "Ad info not found", ErrorCode.NOT_FOUND);
  }
  if (adInfo.media.companyUid !== companyUid) {
    throw new HttpError(403, "Ad info does not belong to your company", ErrorCode.MEDIA_SCOPE_MISMATCH);
  }
};

/**
 * Assert that `pageHeaderUid` belongs to a media that belongs to `companyUid`.
 *
 * @param companyUid - Caller's company uid
 * @param pageHeaderUid - Page header uid to verify
 * @throws {HttpError} 404 if page header not found, 403 if page header belongs to another company
 */
export const assertPageHeaderOwnership = async (
  companyUid: string,
  pageHeaderUid: string,
): Promise<void> => {
  const pageHeader = await prisma.pageHeader.findUnique({
    where: { uid: pageHeaderUid },
    select: { media: { select: { companyUid: true } } },
  });
  if (!pageHeader) {
    throw new HttpError(404, "Page header not found", ErrorCode.NOT_FOUND);
  }
  if (pageHeader.media.companyUid !== companyUid) {
    throw new HttpError(403, "Page header does not belong to your company", ErrorCode.MEDIA_SCOPE_MISMATCH);
  }
};

/**
 * Assert that `pageTemplateUid` belongs to a media that belongs to `companyUid`.
 *
 * @param companyUid - Caller's company uid
 * @param pageTemplateUid - Page template uid to verify
 * @throws {HttpError} 404 if page template not found, 403 if page template belongs to another company
 */
export const assertPageTemplateOwnership = async (
  companyUid: string,
  pageTemplateUid: string,
): Promise<void> => {
  const pageTemplate = await prisma.pageTemplate.findUnique({
    where: { uid: pageTemplateUid },
    select: { media: { select: { companyUid: true } } },
  });
  if (!pageTemplate) {
    throw new HttpError(404, "Page template not found", ErrorCode.NOT_FOUND);
  }
  if (pageTemplate.media.companyUid !== companyUid) {
    throw new HttpError(403, "Page template does not belong to your company", ErrorCode.MEDIA_SCOPE_MISMATCH);
  }
};

/**
 * Assert that `pageStructUid` belongs to a media that belongs to `companyUid`.
 *
 * @param companyUid - Caller's company uid
 * @param pageStructUid - Page struct uid to verify
 * @throws {HttpError} 404 if page struct not found, 403 if page struct belongs to another company
 */
export const assertPageStructOwnership = async (
  companyUid: string,
  pageStructUid: string,
): Promise<void> => {
  const pageStruct = await prisma.pageStructInfo.findUnique({
    where: { uid: pageStructUid },
    select: { media: { select: { companyUid: true } } },
  });
  if (!pageStruct) {
    throw new HttpError(404, "Page struct not found", ErrorCode.NOT_FOUND);
  }
  if (pageStruct.media.companyUid !== companyUid) {
    throw new HttpError(403, "Page struct does not belong to your company", ErrorCode.MEDIA_SCOPE_MISMATCH);
  }
};