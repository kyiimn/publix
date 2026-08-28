import { prisma } from "@paper-gen/db";
import { createLogger } from "@paper-gen/core";
import { ProofPrintStatus } from "@paper-gen/dto";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { InitialLayoutBuilder } from "@/modules/editor/page-layout/initial-layout-builder";
import { assertEditionOwnership } from "@/lib/scope-assertions";
import type { PrintControlListQuery, PrintControlRow, PrintControlListResponse, PrintControlPreviewQuery, PrintStatusValue, ProofPrintControlRow, ProofPrintControlRowListResponse, ProofPrintMonitorQuery } from "@paper-gen/dto";
import type { PageStatusValue } from "@paper-gen/dto";

const logger = createLogger("MonitorService");

export class MonitorService {
  getList = async (companyUid: string, query: PrintControlListQuery): Promise<PrintControlListResponse> => {
    const { mediaUid, pubDate, editionUid } = query;

    try {
      const publish = await prisma.publish.findFirst({
        where: { mediaUid, pubDate, media: { companyUid } },
        select: { uid: true, mediaUid: true },
      });
      if (!publish) {
        throw new HttpError(404, "해당 매체·게재일의 출판 정보가 없습니다. 일일 계획을 먼저 생성해주세요.", "PUBLISH_NOT_FOUND");
      }

      const editionInfo = await prisma.editionInfo.findUnique({
        where: { uid: editionUid },
        select: { id: true, mediaUid: true },
      });
      if (!editionInfo || editionInfo.mediaUid !== mediaUid) {
        throw new HttpError(404, "판을 찾을 수 없습니다.", "NOT_FOUND");
      }
      const inputEditionId = editionInfo.id;

      const pagePlans = await prisma.pagePlan.findMany({
        where: { publishUid: publish.uid },
        select: {
          uid: true,
          sectionUid: true,
          regionUid: true,
          pageName: true,
          page: true,
          sectionPage: true,
          colorType: true,
          adInfoUid: true,
          workerUserUid: true,
          pageHeaderUid: true,
          workerUser: { select: { name: true } },
          section: { select: { name: true } },
          region: { select: { name: true } },
          adInfo: { select: { name: true } },
          pageHeader: { select: { name: true } },
        },
      });

      type TempItem = {
        pagePlanUid: string;
        publishUid: string;
        sectionUid: string;
        sectionName: string;
        regionUid: string;
        regionName: string;
        pageName: string;
        page: number;
        sectionPage: number;
        colorType: string;
        workerUserUid: string | null;
        workerUserName: string | null;
        adInfoUid: string | null;
        adInfoName: string | null;
        pageHeaderName: string | null;
        adRegionUid: string | null;
        adRegionName: string | null;
        mediaUid: string;
        pubDate: string;
        editionUid: string;
      };

      const tempItems: TempItem[] = pagePlans.map((plan) => ({
        pagePlanUid: plan.uid,
        publishUid: publish.uid,
        sectionUid: plan.sectionUid,
        sectionName: plan.section.name,
        regionUid: plan.regionUid,
        regionName: plan.region.name,
        pageName: plan.pageName,
        page: plan.page,
        sectionPage: plan.sectionPage,
        colorType: plan.colorType,
        workerUserUid: plan.workerUserUid,
        workerUserName: plan.workerUser?.name ?? null,
        adInfoUid: plan.adInfoUid,
        adInfoName: plan.adInfo?.name ?? null,
        pageHeaderName: plan.pageHeader?.name ?? null,
        adRegionUid: null as string | null,
        adRegionName: null as string | null,
        mediaUid: query.mediaUid,
        pubDate: query.pubDate,
        editionUid: query.editionUid,
      }));

      const planUidsWithAdInfo = pagePlans.filter((p) => p.adInfoUid !== null).map((p) => p.uid);

      const adRegionMap = new Map<string, { adRegionUid: string; adRegionName: string }[]>();

      if (planUidsWithAdInfo.length > 0) {
        const layoutAds = await prisma.pageLayoutAd.findMany({
          where: { planUid: { in: planUidsWithAdInfo } },
          select: { planUid: true, adRegionUid: true, adRegion: { select: { name: true } } },
        });

        for (const ad of layoutAds) {
          const regions = adRegionMap.get(ad.planUid) ?? [];
          if (!regions.some((r) => r.adRegionUid === ad.adRegionUid)) {
            regions.push({ adRegionUid: ad.adRegionUid, adRegionName: ad.adRegion.name });
          }
          adRegionMap.set(ad.planUid, regions);
        }
      }

      const expandedItems: TempItem[] = [];
      for (const item of tempItems) {
        if (item.adInfoUid !== null) {
          const regions = adRegionMap.get(item.pagePlanUid);
          if (regions && regions.length > 0) {
            for (const region of regions) {
              expandedItems.push({ ...item, adRegionUid: region.adRegionUid, adRegionName: region.adRegionName });
            }
          } else {
            expandedItems.push(item);
          }
        } else {
          expandedItems.push(item);
        }
      }

      const allPlanUids = expandedItems.map((i) => i.pagePlanUid);
      const uniquePlanUids = [...new Set(allPlanUids)];

      const pageLayouts = await prisma.pageLayout.findMany({
        where: { planUid: { in: uniquePlanUids } },
        select: {
          uid: true,
          planUid: true,
          editionUid: true,
          edition: { select: { id: true, uid: true } },
          status: true,
          pressedCount: true,
          pressedAt: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      const layoutByPlanUid = new Map<string, typeof pageLayouts>();
      for (const layout of pageLayouts) {
        const arr = layoutByPlanUid.get(layout.planUid) ?? [];
        arr.push(layout);
        layoutByPlanUid.set(layout.planUid, arr);
      }

      const planUidsWithAdRegion = expandedItems.filter((i) => i.adRegionUid !== null).map((i) => i.pagePlanUid);
      const adRegionUids = expandedItems.filter((i) => i.adRegionUid !== null).map((i) => i.adRegionUid!);
      const uniqueAdRegionUids = [...new Set(adRegionUids)];

      type LayoutAdRow = {
        uid: string;
        planUid: string;
        editionUid: string;
        adRegionUid: string;
        edition: { id: number; uid: string };
        status: string;
        pressedCount: number;
        pressedAt: Date | null;
        createdAt: Date;
        updatedAt: Date;
      };

      const layoutAdByPlanAndRegion = new Map<string, LayoutAdRow[]>();

      if (uniquePlanUids.length > 0 && uniqueAdRegionUids.length > 0) {
        const layoutAds = await prisma.pageLayoutAd.findMany({
          where: {
            planUid: { in: planUidsWithAdRegion },
            adRegionUid: { in: uniqueAdRegionUids },
          },
          select: {
            uid: true,
            planUid: true,
            editionUid: true,
            adRegionUid: true,
            edition: { select: { id: true, uid: true } },
            status: true,
            pressedCount: true,
            pressedAt: true,
            createdAt: true,
            updatedAt: true,
          },
        });

        for (const ad of layoutAds) {
          const key = `${ad.planUid}_${ad.adRegionUid}`;
          const arr = layoutAdByPlanAndRegion.get(key) ?? [];
          arr.push(ad as unknown as LayoutAdRow);
          layoutAdByPlanAndRegion.set(key, arr);
        }
      }

      const items: PrintControlRow[] = [];

      for (const item of expandedItems) {
        const layoutsForPlan = layoutByPlanUid.get(item.pagePlanUid) ?? [];
        const matchedLayout = layoutsForPlan
          .filter((l) => l.edition.id <= inputEditionId)
          .sort((a, b) => b.edition.id - a.edition.id)[0] ?? undefined;

        if (item.adRegionUid !== null) {
          const key = `${item.pagePlanUid}_${item.adRegionUid}`;
          const adsForRegion = layoutAdByPlanAndRegion.get(key) ?? [];
          const matchedAd = adsForRegion
            .filter((a) => a.edition.id <= inputEditionId)
            .sort((a, b) => b.edition.id - a.edition.id)[0] ?? undefined;

          const adMatch = matchedAd && matchedAd.editionUid === editionUid;
          const pageMatch = matchedLayout && matchedLayout.editionUid === editionUid;

          if (!adMatch && !pageMatch) continue;

          items.push({
            uid: (matchedLayout ?? matchedAd!)?.uid ?? "",
            pagePlanUid: item.pagePlanUid,
            publishUid: item.publishUid,
            mediaUid: item.mediaUid,
            pubDate: item.pubDate,
            editionUid: item.editionUid,
            sectionUid: item.sectionUid,
            sectionName: item.sectionName,
            regionUid: item.regionUid,
            regionName: item.regionName,
            pageName: item.pageName,
            page: item.page,
            sectionPage: item.sectionPage,
            colorType: item.colorType as "CMYK" | "GRAY" | "RGB",
            workerUserUid: item.workerUserUid,
            workerUserName: item.workerUserName,
            adInfoUid: item.adInfoUid,
            adInfoName: item.adInfoName,
            adRegionUid: item.adRegionUid,
            adRegionName: item.adRegionName,
            pageHeaderName: item.pageHeaderName,
            pageLayoutUid: matchedLayout?.uid ?? null,
            pageEditionUid: matchedLayout?.editionUid ?? null,
            pageStatus: (matchedLayout?.status as PageStatusValue) ?? null,
            pagePressedCount: matchedLayout?.pressedCount ?? null,
            pagePressedAt: (matchedLayout?.status === "PRESS" && matchedLayout?.pressedAt) ? matchedLayout.pressedAt.toISOString() : null,
            pageCreatedAt: matchedLayout?.createdAt.toISOString() ?? null,
            pageUpdatedAt: matchedLayout?.updatedAt.toISOString() ?? null,
            pageLayoutAdUid: matchedAd?.uid ?? null,
            adEditionUid: matchedAd?.editionUid ?? null,
            adStatus: (matchedAd?.status as PageStatusValue) ?? null,
            adPressedCount: matchedAd?.pressedCount ?? null,
            adPressedAt: (matchedAd?.status === "PRESS" && matchedAd?.pressedAt) ? matchedAd.pressedAt.toISOString() : null,
            adCreatedAt: matchedAd?.createdAt.toISOString() ?? null,
            adUpdatedAt: matchedAd?.updatedAt.toISOString() ?? null,
            adAt: null,
            pdfAt: null,
            psAt: null,
            sent: null,
            printable: (matchedLayout?.status === "PRESS" && matchedAd?.status === "PRESS"),
            outputInfoUid: null,
            outputInfoName: null,
            printControlVersion: null,
            printStatus: null,
            highlight: false,
          });
        } else {
          if (!matchedLayout || matchedLayout.editionUid !== editionUid) continue;

          items.push({
            uid: matchedLayout.uid,
            pagePlanUid: item.pagePlanUid,
            publishUid: item.publishUid,
            mediaUid: item.mediaUid,
            pubDate: item.pubDate,
            editionUid: item.editionUid,
            sectionUid: item.sectionUid,
            sectionName: item.sectionName,
            regionUid: item.regionUid,
            regionName: item.regionName,
            pageName: item.pageName,
            page: item.page,
            sectionPage: item.sectionPage,
            colorType: item.colorType as "CMYK" | "GRAY" | "RGB",
            workerUserUid: item.workerUserUid,
            workerUserName: item.workerUserName,
            adInfoUid: item.adInfoUid,
            adInfoName: item.adInfoName,
            adRegionUid: item.adRegionUid,
            adRegionName: item.adRegionName,
            pageHeaderName: item.pageHeaderName,
            pageLayoutUid: matchedLayout.uid,
            pageEditionUid: matchedLayout.editionUid,
            pageStatus: matchedLayout.status as PageStatusValue,
            pagePressedCount: matchedLayout.pressedCount,
            pagePressedAt: (matchedLayout.status === "PRESS" && matchedLayout.pressedAt) ? matchedLayout.pressedAt.toISOString() : null,
            pageCreatedAt: matchedLayout.createdAt.toISOString(),
            pageUpdatedAt: matchedLayout.updatedAt.toISOString(),
            pageLayoutAdUid: null,
            adEditionUid: null,
            adStatus: null,
            adPressedCount: null,
            adPressedAt: null,
            adCreatedAt: null,
            adUpdatedAt: null,
            adAt: null,
            pdfAt: null,
            psAt: null,
            sent: null,
            printable: matchedLayout.status === "PRESS",
            outputInfoUid: null,
            outputInfoName: null,
            printControlVersion: null,
            printStatus: null,
            highlight: false,
          });
        }
      }

      items.sort((a, b) => a.page - b.page || a.regionName.localeCompare(b.regionName));

      const printControls = await prisma.printControl.findMany({
        where: { publishUid: publish.uid, editionUid },
        select: { planUid: true, adRegionUid: true, outputUid: true, version: true, status: true, pdfAt: true, psAt: true },
      });

      type PrintControlInfo = { outputUid: string | null; version: number; status: PrintStatusValue; pdfAt: Date | null; psAt: Date | null };
      const outputUidSet = new Set<string>();
      const pcMap = new Map<string, PrintControlInfo>();
      for (const pc of printControls) {
        const key = pc.adRegionUid ? `${pc.planUid}_${pc.adRegionUid}` : pc.planUid;
        pcMap.set(key, { outputUid: pc.outputUid, version: pc.version, status: pc.status as PrintStatusValue, pdfAt: pc.pdfAt, psAt: pc.psAt });
        if (pc.outputUid) outputUidSet.add(pc.outputUid);
      }

      const outputInfoNames = outputUidSet.size > 0
        ? await prisma.outputInfo.findMany({
            where: { uid: { in: [...outputUidSet] }, companyUid },
            select: { uid: true, name: true },
          })
        : [];
      const outputNameMap = new Map(outputInfoNames.map((o) => [o.uid, o.name]));

      for (const item of items) {
        const key = item.adRegionUid ? `${item.pagePlanUid}_${item.adRegionUid}` : item.pagePlanUid;
        const pcInfo = pcMap.get(key);
        item.outputInfoUid = pcInfo?.outputUid ?? null;
        item.outputInfoName = pcInfo?.outputUid ? (outputNameMap.get(pcInfo.outputUid) ?? null) : null;
        item.printControlVersion = pcInfo?.version ?? null;
        item.printStatus = pcInfo?.status ?? null;
        item.pdfAt = pcInfo?.pdfAt ? pcInfo.pdfAt.toISOString() : null;
        item.psAt = pcInfo?.psAt ? pcInfo.psAt.toISOString() : null;
      }

      return { items };
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  getPreview = async (companyUid: string, query: PrintControlPreviewQuery): Promise<Record<string, unknown>> => {
    const { publishUid, planUid, editionUid, adRegionUid } = query;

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
      select: { uid: true, editionUid: true, edition: { select: { id: true } } },
    });
    const matchedLayout = pageLayouts
      .filter((l) => l.edition.id <= inputEditionId)
      .sort((a, b) => b.edition.id - a.edition.id)[0];
    if (!matchedLayout) {
      throw new HttpError(404, "지면 레이아웃을 찾을 수 없습니다.", "NOT_FOUND");
    }

    let matchedAdUid: string | null = null;
    if (plan.adInfoUid && adRegionUid) {
      const layoutAds = await prisma.pageLayoutAd.findMany({
        where: { planUid, adRegionUid },
        select: { uid: true, editionUid: true, edition: { select: { id: true } } },
      });
      const matchedAd = layoutAds
        .filter((a) => a.edition.id <= inputEditionId)
        .sort((a, b) => b.edition.id - a.edition.id)[0];
      matchedAdUid = matchedAd?.uid ?? null;
    }

    const builder = new InitialLayoutBuilder(companyUid);
    return builder.buildPreview(matchedLayout.uid, matchedAdUid, true, true);
  };

  /**
   * 교정지 출력 현황 목록을 조회한다 (공정모니터링).
   * `mediaUid` + `pubDate`로 스코프를 지정하며, PagePlan → Publish 조인으로
   * 게재일을 필터링한다. `pageType`에 따라 PageLayout/PageLayoutAd를 조인해
   * 면·섹션·판 정보를 평탄화한다.
   *
   * @param companyUid - 호출자 회사 uid (JWT)
   * @param query - 목록 조회 쿼리 (mediaUid, pubDate)
   * @returns 교정출력 현황 행 목록
   */
  getProofPrintList = async (
    companyUid: string,
    query: ProofPrintMonitorQuery,
  ): Promise<ProofPrintControlRowListResponse> => {
    const { mediaUid, pubDate } = query;

    const media = await prisma.mediaInfo.findUnique({
      where: { uid: mediaUid },
      select: { uid: true, companyUid: true },
    });
    if (!media || media.companyUid !== companyUid) {
      throw new HttpError(404, "매체를 찾을 수 없습니다.", "NOT_FOUND");
    }

    const controls = await prisma.proofPrintControl.findMany({
      where: { mediaUid },
      orderBy: { createdAt: "desc" },
      include: {
        printer: { select: { name: true } },
        printedUser: { select: { name: true } },
      },
    });
    if (controls.length === 0) {
      return { items: [], total: 0 };
    }

    const pageLayoutTargets = controls
      .filter((c) => c.pageType === "PAGE_LAYOUT")
      .map((c) => c.targetUid);
    const pageLayoutAdTargets = controls
      .filter((c) => c.pageType === "PAGE_LAYOUT_AD")
      .map((c) => c.targetUid);

    const [layouts, layoutAds] = await Promise.all([
      pageLayoutTargets.length > 0
        ? prisma.pageLayout.findMany({
            where: { uid: { in: pageLayoutTargets }, plan: { publish: { pubDate, media: { companyUid } } } },
            select: {
              uid: true,
              editionUid: true,
              edition: { select: { name: true } },
              plan: {
                select: {
                  page: true,
                  pageName: true,
                  sectionPage: true,
                  section: { select: { name: true } },
                  publish: { select: { pubDate: true } },
                },
              },
            },
          })
        : Promise.resolve([]),
      pageLayoutAdTargets.length > 0
        ? prisma.pageLayoutAd.findMany({
            where: { uid: { in: pageLayoutAdTargets }, plan: { publish: { pubDate, media: { companyUid } } } },
            select: {
              uid: true,
              editionUid: true,
              edition: { select: { name: true } },
              plan: {
                select: {
                  page: true,
                  pageName: true,
                  sectionPage: true,
                  section: { select: { name: true } },
                  publish: { select: { pubDate: true } },
                },
              },
            },
          })
        : Promise.resolve([]),
    ]);

    const layoutMap = new Map(layouts.map((l) => [l.uid, l]));
    const layoutAdMap = new Map(layoutAds.map((a) => [a.uid, a]));

    const items: ProofPrintControlRow[] = [];
    for (const control of controls) {
      const info = control.pageType === "PAGE_LAYOUT"
        ? layoutMap.get(control.targetUid)
        : layoutAdMap.get(control.targetUid);
      // target 지면이 다른 게재일이거나 스코프 밖이면 이 게재일 검색에서 제외
      if (!info) continue;
      items.push({
        uid: control.uid,
        mediaUid: control.mediaUid,
        printerName: control.printer.name,
        pageType: control.pageType,
        targetUid: control.targetUid,
        status: control.status,
        printedUserName: control.printedUser.name,
        pubDate: info.plan.publish.pubDate,
        page: info.plan.page,
        sectionName: info.plan.section.name,
        sectionPage: info.plan.sectionPage,
        editionUid: info.editionUid,
        editionName: info.edition.name,
        pageName: info.plan.pageName,
        createdAt: control.createdAt.toISOString(),
        updatedAt: control.updatedAt.toISOString(),
      });
    }

    return { items, total: items.length };
  };

  /**
   * 교정지 출력을 재시도한다 (공정모니터링).
   * 대상 레코드의 상태를 INIT으로 되돌려 워커가 다시 출력을 시도하도록 한다.
   * 회사 스코프는 media 관계를 경유해 검증한다.
   *
   * @param companyUid - 호출자 회사 uid (JWT)
   * @param uid - ProofPrintControl uid
   * @throws HttpError 404 if not found or outside company scope
   */
  retryProofPrint = async (companyUid: string, uid: string): Promise<void> => {
    const entity = await prisma.proofPrintControl.findUnique({
      where: { uid },
      select: { uid: true, status: true, media: { select: { companyUid: true } } },
    });
    if (!entity || entity.media.companyUid !== companyUid) {
      throw new HttpError(404, "Proof print control not found", "NOT_FOUND");
    }

    await prisma.proofPrintControl.update({
      where: { uid },
      data: { status: ProofPrintStatus.INIT },
    });
    logger.log("ProofPrintControl retry requested", { uid, previousStatus: entity.status });
  };
}