import { prisma, type Prisma } from "@publix/cts-db";
import { ErrorCode } from "@publix/core";
import { MCP_LIMIT_UNLIMITED } from "@publix/cts-dto";
import { HttpError } from "./http-error";

type QuotaDb = Pick<typeof prisma, "companyRole" | "pagePlan" | "image" | "ad" | "agentGrant">;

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
 * 업체(companyUid)의 CompanyRole 한도(userLimit/mediaLimit/pageLimit/storageLimit/mcpLimit)를 조회한다.
 * CompanyRole이 없는 업체는 각 한도를 0(무제한)으로 간주한다.
 *
 * @param companyUid - 한도를 조회할 업체 uid
 * @param db - 쿼리를 실행할 Prisma 클라이언트(트랜잭션 내부에서는 `tx` 전달)
 * @returns { userLimit, mediaLimit, pageLimit, storageLimit, mcpLimit } 한도 값. 0은 무제한을 의미한다.
 */
export const getCompanyLimits = async (
  companyUid: string,
  db: QuotaDb = prisma,
): Promise<{ userLimit: number; mediaLimit: number; pageLimit: number; storageLimit: number; mcpLimit: number }> => {
  const role = await db.companyRole.findUnique({
    where: { companyUid },
    select: { userLimit: true, mediaLimit: true, pageLimit: true, storageLimit: true, mcpLimit: true },
  });
  return {
    userLimit: role?.userLimit ?? 0,
    mediaLimit: role?.mediaLimit ?? 0,
    pageLimit: role?.pageLimit ?? 0,
    storageLimit: role?.storageLimit ?? 0,
    mcpLimit: role?.mcpLimit ?? MCP_LIMIT_UNLIMITED,
  };
};

/**
 * 업체의 "유효 MCP 접속 수"를 센다.
 *
 * 유효 grant = isUse=true && revokedAt=null && (expiresAt=null || expiresAt > now)인
 * 해당 업체 소속 AgentGrant. MCP가 stateless이므로 접속 수의 정의는 이 count다.
 *
 * @param companyUid - 업체 uid
 * @param db - 쿼리 클라이언트 (`withCompanyQuotaLock` 트랜잭션 내부에서는 `tx` 전달)
 * @returns 유효 grant 수
 * @throws 없음
 *
 * @example
 * ```typescript
 * const count = await countValidMcpGrants(companyUid, tx);
 * if (count >= mcpLimit) return null; // 차단
 * ```
 */
export const countValidMcpGrants = async (
  companyUid: string,
  db: Pick<typeof prisma, "agentGrant"> = prisma,
): Promise<number> =>
  db.agentGrant.count({
    where: {
      companyUid,
      isUse: true,
      revokedAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
  });

/**
 * 게재일(publish) 단위 지면 수 한도(`pageLimit`)를 검증한다.
 *
 * `pageLimit`은 업체(`CompanyRole`)별로 설정된 **게재일 1건당 PagePlan(지면) 행 수** 상한이며,
 * `0`이면 무제한이다. 이미 한도에 도달한 상태라면 `PAGE_LIMIT_EXCEEDED`(422)를 던진다.
 *
 * 사전 검사가 가능한 단건 추가 경로(일일계획 "지면 추가", 에디터 "새 지면 만들기")에서 사용한다.
 * 일일계획 생성(`generateDaily`)은 트랜잭션 내부에서 생성 후 건수를 비교해야 하므로 이 헬퍼를 쓰지 않는다.
 *
 * @param companyUid - 한도를 조회할 업체 uid
 * @param publishUid - 지면을 추가할 게재일(Publish) uid
 * @param db - 쿼리를 실행할 Prisma 클라이언트(트랜잭션 내부에서는 `tx` 전달)
 * @returns 없음
 * @throws {HttpError} 422 `PAGE_LIMIT_EXCEEDED` — 현재 PagePlan 수가 `pageLimit` 이상인 경우
 * @example
 * ```typescript
 * await withCompanyQuotaLock(companyUid, async (tx) => {
 *   await assertPageLimitAvailable(companyUid, publish.uid, tx);
 *   return tx.pagePlan.create({ data });
 * });
 * ```
 */
export const assertPageLimitAvailable = async (
  companyUid: string,
  publishUid: string,
  db: QuotaDb = prisma,
): Promise<void> => {
  const { pageLimit } = await getCompanyLimits(companyUid, db);
  if (pageLimit <= 0) return;

  const count = await db.pagePlan.count({ where: { publishUid } });
  if (count >= pageLimit) {
    throw new HttpError(422, "해당 게재일의 면 수 한도를 초과했습니다.", ErrorCode.PAGE_LIMIT_EXCEEDED);
  }
};

const BYTES_PER_GIGABYTE = 1024 ** 3;

/**
 * 업체의 이미지/광고 데이터 사용량(바이트)을 계산한다.
 *
 * `Image.fileSize` + `Ad.fileSize`를 업체 소속 매체 기준으로 합산한다.
 * 파생 파일(work/thumb PNG), 폰트, 레이아웃, 인쇄 산출물은 포함하지 않는다.
 *
 * @param companyUid - 사용량을 계산할 업체 uid
 * @param db - 쿼리를 실행할 Prisma 클라이언트(트랜잭션 내부에서는 `tx` 전달)
 * @returns 이미지/광고 원본 파일 크기 합계(바이트)
 * @throws 없음
 * @example
 * ```typescript
 * const usedBytes = await getCompanyStorageUsage(companyUid);
 * // 1_500_000_000 (약 1.4GB)
 * ```
 */
export const getCompanyStorageUsage = async (
  companyUid: string,
  db: QuotaDb = prisma,
): Promise<number> => {
  const [imageSum, adSum] = await Promise.all([
    db.image.aggregate({ _sum: { fileSize: true }, where: { media: { companyUid } } }),
    db.ad.aggregate({ _sum: { fileSize: true }, where: { media: { companyUid } } }),
  ]);
  return (imageSum._sum.fileSize ?? 0) + (adSum._sum.fileSize ?? 0);
};

/**
 * 이미지/광고 데이터 추가가 업체의 `storageLimit`(GB)을 초과하는지 검증한다.
 *
 * `storageLimit`이 `0`이면 무제한이므로 아무 것도 하지 않는다.
 * `getCompanyStorageUsage`로 현재 사용량을 계산하고, `현재 사용량 + 추가 바이트`가
 * 한도를 넘으면 `STORAGE_LIMIT_EXCEEDED`(422)를 던진다.
 *
 * @param companyUid - 한도를 조회할 업체 uid
 * @param incomingBytes - 추가로 저장할 데이터 크기(바이트). 실제 업로드 버퍼 길이를 넘긴다.
 * @param db - 쿼리를 실행할 Prisma 클라이언트(트랜잭션 내부에서는 `tx` 전달)
 * @returns 없음
 * @throws {HttpError} 422 `STORAGE_LIMIT_EXCEEDED` — 추가 후 사용량이 한도를 초과하는 경우
 * @example
 * ```typescript
 * await withCompanyQuotaLock(companyUid, async (tx) => {
 *   await assertStorageAvailable(companyUid, file.buffer.length, tx);
 *   return tx.image.create({ data });
 * });
 * ```
 */
export const assertStorageAvailable = async (
  companyUid: string,
  incomingBytes: number,
  db: QuotaDb = prisma,
): Promise<void> => {
  const { storageLimit } = await getCompanyLimits(companyUid, db);
  if (storageLimit <= 0) return;

  const limitBytes = storageLimit * BYTES_PER_GIGABYTE;
  const usedBytes = await getCompanyStorageUsage(companyUid, db);
  if (usedBytes + incomingBytes > limitBytes) {
    throw new HttpError(422, "데이터 용량 한도를 초과했습니다.", ErrorCode.STORAGE_LIMIT_EXCEEDED);
  }
};

/**
 * 현재 트랜잭션에서 업체 단위 쿼터 advisory lock을 획득한다.
 *
 * 동일 업체에 대한 한도 검사(조회)와 생성(쓰기)을 직렬화하기 위해
 * PostgreSQL 트랜잭션 스코프 advisory lock을 사용한다. 락은 트랜잭션 종료 시 자동 해제된다.
 *
 * @param tx - advisory lock을 획득할 트랜잭션 클라이언트
 * @param companyUid - 직렬화 기준 업체 uid
 * @returns 없음
 * @throws {Error} 락 획득 쿼리가 실패한 경우
 * @example
 * ```typescript
 * await prisma.$transaction(async (tx) => {
 *   await acquireCompanyQuotaLock(tx, companyUid);
 *   // ... 한도 검사 + 생성
 * });
 * ```
 */
export const acquireCompanyQuotaLock = async (
  tx: Prisma.TransactionClient,
  companyUid: string,
): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(('x' || substr(md5(${companyUid}), 1, 16))::bit(64)::bigint)`;
};

/**
 * 업체 단위 쿼터 검사와 쓰기를 하나의 트랜잭션 + advisory lock으로 실행한다.
 *
 * `run` 내부에서 한도 헬퍼에 `tx`를 넘겨 조회와 쓰기가 같은 락 구간에서 수행되도록 한다.
 * 이로써 동시 요청 시 한도 경계에서 초과 생성되는 TOCTOU 경쟁을 막는다.
 *
 * @param companyUid - 직렬화 기준 업체 uid
 * @param run - 락 보유 상태에서 실행할 트랜잭션 작업
 * @returns `run`의 반환값
 * @throws `run`이 던진 오류를 그대로 전파한다
 * @example
 * ```typescript
 * const plan = await withCompanyQuotaLock(companyUid, async (tx) => {
 *   await assertPageLimitAvailable(companyUid, publishUid, tx);
 *   return tx.pagePlan.create({ data });
 * });
 * ```
 */
export const withCompanyQuotaLock = async <T>(
  companyUid: string,
  run: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> =>
  prisma.$transaction(async (tx) => {
    await acquireCompanyQuotaLock(tx, companyUid);
    return run(tx);
  });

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