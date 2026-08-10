import { join } from "node:path";
import { prisma } from "@paper-gen/db";
import { createLogger } from "@paper-gen/core";
import { buildStorageDir } from "@paper-gen/storage";
import { storage } from "@/lib/storage";
import { InitialLayoutBuilder } from "./initial-layout-builder";

const logger = createLogger("PageLayoutCreator");

/** 판 선택 결과 */
type ResolvedEdition = {
  uid: string;
  name: string;
};

/**
 * 일일계획 생성/지면추가 시 PageLayoutAd(광고 지면) 자동 생성 기준.
 *
 * 해당 매체의 활성(`isUse=true`) 광고지역(AdRegionInfo)이 정확히 하나뿐인 경우,
 * 광고 지면(`adInfoUid`가 설정된 PagePlan)에 대해 사용자가 광고편집기에서
 * 별도로 "광고지역 설정"을 하지 않아도 PageLayoutAd 행과 ad-layout 파일을
 * 일일계획 생성 단계에서 함께 생성한다.
 *
 * 활성 광고지역이 0개이거나 2개 이상이면 기존 동작(미설정)을 유지한다.
 */
const SINGLE_AD_REGION_THRESHOLD = 1;

/**
 * 해당 매체의 활성 판 중 사용할 판을 선택한다.
 *
 * 우선순위:
 * 1. `preferredEditionUid`가 활성(isUse=true)이고 같은 매체에 속하면 그 판을 사용
 * 2. 그렇지 않으면 활성 판 중 `id`가 가장 낮은 판으로 대체
 *
 * @param mediaUid - 매체 uid
 * @param preferredEditionUid - 우선적으로 사용할 판 uid (활성 상태여야 함)
 * @returns 선택된 판 정보, 활성 판이 없으면 null
 *
 * @example
 * const edition = await resolveActiveEdition(mediaUid, dto.editionUid);
 * // → { uid: "...", id: 1, name: "조간" }
 */
const resolveActiveEdition = async (
  mediaUid: string,
  preferredEditionUid?: string,
): Promise<ResolvedEdition | null> => {
  if (preferredEditionUid) {
    const preferred = await prisma.editionInfo.findUnique({
      where: { uid: preferredEditionUid },
      select: { uid: true, name: true, isUse: true, mediaUid: true },
    });
    if (preferred && preferred.isUse && preferred.mediaUid === mediaUid) {
      return { uid: preferred.uid, name: preferred.name };
    }
  }

  return prisma.editionInfo.findFirst({
    where: { mediaUid, isUse: true },
    orderBy: [{ id: "asc" }],
    select: { uid: true, name: true },
  });
};

/**
 * 해당 매체의 활성(`isUse=true`) 광고지역을 `sort` 오름차순으로 조회한다.
 *
 * @param mediaUid - 매체 uid
 * @returns 활성 광고지역 uid 배열 (빈 배열 가능)
 */
const resolveActiveAdRegions = async (mediaUid: string): Promise<string[]> => {
  const regions = await prisma.adRegionInfo.findMany({
    where: { mediaUid, isUse: true },
    orderBy: [{ sort: "asc" }],
    select: { uid: true },
  });
  return regions.map((r) => r.uid);
};

/**
 * 단일 PagePlan + 판 조합에 대해 PageLayout(EDIT) 행과 지면데이터 파일을 생성한다.
 *
 * `InitialLayoutBuilder`로 초기 지면 데이터를 빌드해 storage에 파일로 작성하고,
 * `status="EDIT"`인 PageLayout 행을 생성한다. PageLayoutAd 생성은 호출자가
 * 별도로 `createAdLayoutWithFile`을 호출해 처리한다.
 *
 * 이미 동일 plan+edition의 PageLayout이 존재하면 건너뛴다.
 *
 * @param companyUid - 회사 범위 (storage 경로 구성용)
 * @param planUid - PagePlan uid
 * @param pubDate - 게재일 (YYYYMMDD, storage 경로 분할용)
 * @param edition - 선택된 판 정보
 * @param userUid - 작업 사용자 uid (createdUserUid 주입용)
 * @returns 생성된 PageLayout { uid, version }, 건너뛴 경우 null
 * @throws HttpError 422 if PagePlan에 pageHeaderUid도 pageTemplateUid도 없음 (InitialLayoutBuilder)
 * @throws HttpError 500 if 헤더/템플릿 storage 파일 읽기 실패 (InitialLayoutBuilder)
 *
 * @example
 * const layout = await createPageLayoutWithFile(companyUid, planUid, "20260727", edition, userUid);
 * // → { uid: "...", version: 1 } or null (already exists)
 */
const createPageLayoutWithFile = async (
  companyUid: string,
  planUid: string,
  pubDate: string,
  edition: ResolvedEdition,
  userUid: string,
): Promise<{ uid: string; version: number } | null> => {
  const existing = await prisma.pageLayout.findUnique({
    where: { planUid_editionUid: { planUid, editionUid: edition.uid } },
    select: { uid: true },
  });
  if (existing) {
    logger.warn("PageLayout already exists for plan+edition — creation skipped", { planUid, editionUid: edition.uid });
    return null;
  }

  const builder = new InitialLayoutBuilder(companyUid);
  const documentData = await builder.build(planUid, edition.uid);

  const layout = await prisma.pageLayout.create({
    data: {
      planUid,
      editionUid: edition.uid,
      status: "EDIT",
      isLock: false,
      pressedCount: 0,
      pressedAt: null,
      createdUserUid: userUid,
    },
    select: { uid: true, version: true },
  });

  const layoutDir = buildStorageDir("layout", companyUid, { pubDate });
  const layoutPath = join(layoutDir, `${layout.uid}.${layout.version}.json`);
  const layoutBuffer = Buffer.from(JSON.stringify(documentData), "utf-8");
  await storage.writeRaw(layoutPath, layoutBuffer);

  logger.log("PageLayout created with initial layout file", {
    planUid,
    layoutUid: layout.uid,
    editionUid: edition.uid,
    editionName: edition.name,
    path: layoutPath,
  });

  return { uid: layout.uid, version: layout.version };
};

/**
 * 단일 PagePlan + 판 + 광고지역 조합에 대해 PageLayoutAd(EDIT) 행과
 * ad-layout 지면데이터 파일을 생성한다.
 *
 * `InitialLayoutBuilder`를 `'ad'` 모드로 호출해 초기 ad-layout 데이터를 빌드하고
 * storage에 파일로 작성한 뒤, `status="EDIT"`인 PageLayoutAd 행을 생성한다.
 *
 * 이미 동일 (planUid, editionUid, adRegionUid) 조합이 존재하면 건너뛴다.
 *
 * @param companyUid - 회사 범위 (storage 경로 구성용)
 * @param planUid - PagePlan uid
 * @param pubDate - 게재일 (YYYYMMDD, storage 경로 분할용)
 * @param edition - 선택된 판 정보
 * @param adRegionUid - 광고지역 uid
 * @param userUid - 작업 사용자 uid (createdUserUid 주입용)
 * @returns 생성된 PageLayoutAd uid, 건너뛴 경우 null
 * @throws HttpError 404 if PagePlan/EditionInfo not found (InitialLayoutBuilder)
 * @throws HttpError 422 if PagePlan에 pageHeaderUid도 pageTemplateUid도 없음 (InitialLayoutBuilder)
 * @throws HttpError 500 if 헤더/템플릿 storage 파일 읽기 실패 (InitialLayoutBuilder)
 *
 * @example
 * const adUid = await createAdLayoutWithFile(companyUid, planUid, "20260727", edition, adRegionUid, userUid);
 * // → "..." or null (already exists)
 */
const createAdLayoutWithFile = async (
  companyUid: string,
  planUid: string,
  pubDate: string,
  edition: ResolvedEdition,
  adRegionUid: string,
  userUid: string,
): Promise<string | null> => {
  const existing = await prisma.pageLayoutAd.findUnique({
    where: { planUid_editionUid_adRegionUid: { planUid, editionUid: edition.uid, adRegionUid } },
    select: { uid: true },
  });
  if (existing) {
    logger.warn("PageLayoutAd already exists for plan+edition+adRegion — creation skipped", { planUid, editionUid: edition.uid, adRegionUid });
    return null;
  }

  const builder = new InitialLayoutBuilder(companyUid);
  const documentData = await builder.build(planUid, edition.uid, "ad");
  const layoutBuffer = Buffer.from(JSON.stringify(documentData), "utf-8");

  const entity = await prisma.pageLayoutAd.create({
    data: {
      planUid,
      editionUid: edition.uid,
      adRegionUid,
      status: "EDIT",
      isLock: false,
      pressedCount: 0,
      pressedAt: null,
      createdUserUid: userUid,
    },
    select: { uid: true },
  });

  const adLayoutDir = buildStorageDir("ad-layout", companyUid, { pubDate });
  const layoutPath = join(adLayoutDir, `${entity.uid}.json`);
  await storage.writeRaw(layoutPath, layoutBuffer);

  logger.log("PageLayoutAd created with initial ad-layout file", {
    planUid,
    layoutAdUid: entity.uid,
    editionUid: edition.uid,
    editionName: edition.name,
    adRegionUid,
    path: layoutPath,
  });

  return entity.uid;
};

/**
 * 단일 PagePlan에 대해 기본 PageLayout(가장 낮은 id 활성 판, EDIT) +
 * 지면데이터 파일을 생성한다.
 *
 * 해당 매체의 활성 광고지역이 정확히 하나뿐이고 PagePlan이 광고 지면
 * (`adInfoUid` 설정)인 경우, PageLayoutAd 행과 ad-layout 파일도 함께 생성한다.
 * 그 외의 경우 PageLayoutAd는 생성하지 않는다 (기존 동작).
 *
 * 활성 판이 없으면 건너뛴다.
 *
 * @param companyUid - 회사 범위
 * @param planUid - PagePlan uid
 * @param mediaUid - 매체 uid
 * @param pubDate - 게재일 (YYYYMMDD)
 * @param userUid - 작업 사용자 uid (PageLayout.createdUserUid 주입용)
 * @param preferredEditionUid - 우선적으로 사용할 판 uid (활성 상태여야 함)
 * @returns 없음
 * @throws HttpError 422/500 via InitialLayoutBuilder
 *
 * @example
 * await createInitialPageLayout(companyUid, plan.uid, dto.mediaUid, "20260727", userUid, dto.editionUid);
 */
const createInitialPageLayout = async (
  companyUid: string,
  planUid: string,
  mediaUid: string,
  pubDate: string,
  userUid: string,
  preferredEditionUid?: string,
): Promise<void> => {
  const edition = await resolveActiveEdition(mediaUid, preferredEditionUid);
  if (!edition) {
    logger.warn("No active edition found for media — PageLayout creation skipped", { planUid, mediaUid });
    return;
  }

  await createPageLayoutWithFile(companyUid, planUid, pubDate, edition, userUid);

  const [plan, adRegions] = await Promise.all([
    prisma.pagePlan.findUnique({ where: { uid: planUid }, select: { adInfoUid: true } }),
    resolveActiveAdRegions(mediaUid),
  ]);
  const singleAdRegionUid = adRegions.length === SINGLE_AD_REGION_THRESHOLD ? adRegions[0] : null;
  if (plan?.adInfoUid && singleAdRegionUid) {
    await createAdLayoutWithFile(companyUid, planUid, pubDate, edition, singleAdRegionUid, userUid);
  }
};

/**
 * 한 Publish에 연결된 모든 PagePlan에 대해 기본 PageLayout(가장 낮은 id 활성 판,
 * EDIT) + 지면데이터 파일을 생성한다.
 *
 * 해당 매체의 활성 광고지역이 정확히 하나뿐인 경우, 광고 지면(`adInfoUid`가
 * 설정된 PagePlan)에 대해 PageLayoutAd 행과 ad-layout 파일도 함께 생성한다.
 * 그 외의 경우 PageLayoutAd는 생성하지 않는다 (기존 동작).
 *
 * 모든 PagePlan이 같은 매체에 속하므로 판과 광고지역은 한 번만 조회하고,
 * 각 PagePlan마다 PageLayout 생성을 시도한다. 이미 존재하는 plan+edition 조합은 건너뛴다.
 *
 * @param companyUid - 회사 범위
 * @param publishUid - Publish uid (PagePlan 조회용)
 * @param mediaUid - 매체 uid
 * @param pubDate - 게재일 (YYYYMMDD)
 * @param userUid - 작업 사용자 uid (PageLayout.createdUserUid 주입용)
 * @returns 없음
 * @throws HttpError 422/500 via InitialLayoutBuilder
 *
 * @example
 * await createInitialPageLayoutsForPublish(companyUid, publish.uid, mediaUid, "20260727", userUid);
 */
const createInitialPageLayoutsForPublish = async (
  companyUid: string,
  publishUid: string,
  mediaUid: string,
  pubDate: string,
  userUid: string,
): Promise<void> => {
  const [edition, adRegions] = await Promise.all([
    resolveActiveEdition(mediaUid),
    resolveActiveAdRegions(mediaUid),
  ]);
  if (!edition) {
    logger.warn("No active edition found for media — PageLayout creation skipped", { publishUid, mediaUid });
    return;
  }

  const pagePlans = await prisma.pagePlan.findMany({
    where: { publishUid },
    select: { uid: true, adInfoUid: true },
  });
  if (pagePlans.length === 0) return;

  const singleAdRegionUid = adRegions.length === SINGLE_AD_REGION_THRESHOLD ? adRegions[0] : null;

  for (const dp of pagePlans) {
    await createPageLayoutWithFile(companyUid, dp.uid, pubDate, edition, userUid);
    if (dp.adInfoUid && singleAdRegionUid) {
      await createAdLayoutWithFile(companyUid, dp.uid, pubDate, edition, singleAdRegionUid, userUid);
    }
  }
};

export {
  resolveActiveEdition,
  resolveActiveAdRegions,
  createPageLayoutWithFile,
  createAdLayoutWithFile,
  createInitialPageLayout,
  createInitialPageLayoutsForPublish,
};
export type { ResolvedEdition };