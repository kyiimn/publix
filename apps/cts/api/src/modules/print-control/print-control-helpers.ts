import { prisma } from "@publix/cts-db";
import { HttpError } from "@/lib/http-error";
import { assertEditionOwnership } from "@/lib/scope-assertions";

type LayoutRow = {
  uid: string;
  editionUid: string;
  edition: { id: number; uid: string };
  status: string;
};

type LayoutAdRow = {
  uid: string;
  editionUid: string;
  edition: { id: number; uid: string };
  adRegionUid: string;
  status: string;
};

export type ResolvedPrintTarget = {
  pageLayoutUid: string;
  pageLayoutAdUid: string | null;
  pageStatus: string;
  adStatus: string | null;
  pagePressed: boolean;
  adPressed: boolean;
  printable: boolean;
};

/**
 * publishUid / planUid / editionUid / adRegionUid 로부터 실시간으로
 * PageLayout과 PageLayoutAd를 재조회하여 출력 대상을 해석한다.
 *
 * getList의 Step 5–8 매칭 로직과 동일한 규칙을 적용한다:
 * 1. EditionInfo.id(inputEditionId) 확보
 * 2. planUid의 모든 PageLayout 중 edition.id <= inputEditionId, 가장 높은 edition 선택
 * 3. adInfoUid가 있으면 adRegionUid로 PageLayoutAd 조회, 동일 규칙으로 선택
 * 4. target 여부: matchedLayout.editionUid === editionUid || matchedAd.editionUid === editionUid
 * 5. printable: page/ad 모두 PRESS
 *
 * @param publishUid - Publish uid (소유권 검증용)
 * @param planUid - PagePlan uid
 * @param editionUid - EditionInfo uid (input edition)
 * @param adRegionUid - AdRegion uid (nullable — 광고가 없는 면)
 * @param companyUid - 회사 uid (소유권 검증용)
 * @returns 해석된 출력 대상 정보
 * @throws HttpError 404 if PagePlan/EditionInfo not found or out of scope
 * @throws HttpError 409 NOT_PRINTABLE if target이 아니거나 adRegionUid를 찾을 수 없음
 */
export const resolvePrintTarget = async (
  publishUid: string,
  planUid: string,
  editionUid: string,
  adRegionUid: string | null,
  companyUid: string,
): Promise<ResolvedPrintTarget> => {
  const plan = await prisma.pagePlan.findUnique({
    where: { uid: planUid },
    select: {
      adInfoUid: true,
      publish: { select: { uid: true, media: { select: { companyUid: true } } } },
    },
  });
  if (!plan || plan.publish.uid !== publishUid || plan.publish.media.companyUid !== companyUid) {
    throw new HttpError(404, "지면 계획을 찾을 수 없습니다.", "NOT_FOUND");
  }

  await assertEditionOwnership(companyUid, editionUid);

  const editionInfo = await prisma.editionInfo.findUnique({
    where: { uid: editionUid },
    select: { id: true },
  });
  if (!editionInfo) {
    throw new HttpError(404, "판을 찾을 수 없습니다.", "NOT_FOUND");
  }
  const inputEditionId = editionInfo.id;

  const pageLayouts = await prisma.pageLayout.findMany({
    where: { planUid },
    select: {
      uid: true,
      editionUid: true,
      edition: { select: { id: true, uid: true } },
      status: true,
    },
  });

  const matchedLayout = pickHighestEdition(pageLayouts, inputEditionId);

  let matchedAd: LayoutAdRow | undefined;

  if (plan.adInfoUid) {
    if (!adRegionUid) {
      throw new HttpError(409, "광고 지역을 찾을 수 없습니다.", "NOT_PRINTABLE");
    }

    const layoutAds = await prisma.pageLayoutAd.findMany({
      where: { planUid, adRegionUid },
      select: {
        uid: true,
        editionUid: true,
        edition: { select: { id: true, uid: true } },
        adRegionUid: true,
        status: true,
      },
    });

    matchedAd = pickHighestEdition(layoutAds as unknown as LayoutAdRow[], inputEditionId);

    const adMatch = matchedAd && matchedAd.editionUid === editionUid;
    const pageMatch = matchedLayout && matchedLayout.editionUid === editionUid;
    if (!adMatch && !pageMatch) {
      throw new HttpError(409, "출력 가능한 상태가 아닙니다.", "NOT_PRINTABLE");
    }
  } else {
    if (!matchedLayout || matchedLayout.editionUid !== editionUid) {
      throw new HttpError(409, "출력 가능한 상태가 아닙니다.", "NOT_PRINTABLE");
    }
  }

  const pageStatus = matchedLayout?.status ?? "";
  const adStatus = matchedAd?.status ?? null;
  const pagePressed = pageStatus === "PRESS";
  const adPressed = adStatus === "PRESS";
  const hasAd = plan.adInfoUid !== null;
  const anyPressed = hasAd ? (pagePressed || adPressed) : pagePressed;

  if (!anyPressed) {
    throw new HttpError(409, "강판된 항목이 없습니다.", "NOT_PRINTABLE");
  }

  return {
    pageLayoutUid: matchedLayout!.uid,
    pageLayoutAdUid: matchedAd?.uid ?? null,
    pageStatus,
    adStatus,
    pagePressed,
    adPressed,
    printable: hasAd ? (pagePressed && adPressed) : pagePressed,
  };
};

/**
 * 주어진 행들 중 edition.id <= inputEditionId를 만족하는 가장 높은 edition의 행을 선택한다.
 *
 * @param rows - PageLayout 또는 PageLayoutAd 행 배열
 * @param inputEditionId - 기준 edition id
 * @returns 가장 높은 edition의 행, 또는 undefined
 */
const pickHighestEdition = <T extends { edition: { id: number } }>(
  rows: T[],
  inputEditionId: number,
): T | undefined => {
  return rows
    .filter((r) => r.edition.id <= inputEditionId)
    .sort((a, b) => b.edition.id - a.edition.id)[0];
};