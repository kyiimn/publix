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
 * 단일 PagePlan + 판 조합에 대해 PageLayout(EDIT) 행과 지면데이터 파일을 생성한다.
 *
 * `InitialLayoutBuilder`로 초기 지면 데이터를 빌드해 storage에 파일로 작성하고,
 * `status="EDIT"`인 PageLayout 행을 생성한다. PageLayoutAd는 광고지역 설정이
 * 별도로 필요하므로 여기서 생성하지 않는다.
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
 * 단일 PagePlan에 대해 기본 PageLayout(가장 낮은 id 활성 판, EDIT) +
 * 지면데이터 파일을 생성한다. PageLayoutAd는 제외.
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
};

/**
 * 한 Publish에 연결된 모든 PagePlan에 대해 기본 PageLayout(가장 낮은 id 활성 판,
 * EDIT) + 지면데이터 파일을 생성한다. PageLayoutAd는 제외.
 *
 * 모든 PagePlan이 같은 매체에 속하므로 판은 한 번만 조회하고, 각 PagePlan마다
 * PageLayout 생성을 시도한다. 이미 존재하는 plan+edition 조합은 건너뛴다.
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
  const edition = await resolveActiveEdition(mediaUid);
  if (!edition) {
    logger.warn("No active edition found for media — PageLayout creation skipped", { publishUid, mediaUid });
    return;
  }

  const pagePlans = await prisma.pagePlan.findMany({
    where: { publishUid },
    select: { uid: true },
  });
  if (pagePlans.length === 0) return;

  for (const dp of pagePlans) {
    await createPageLayoutWithFile(companyUid, dp.uid, pubDate, edition, userUid);
  }
};

export {
  resolveActiveEdition,
  createPageLayoutWithFile,
  createInitialPageLayout,
  createInitialPageLayoutsForPublish,
};
export type { ResolvedEdition };