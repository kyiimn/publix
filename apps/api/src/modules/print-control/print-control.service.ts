import { prisma } from "@paper-gen/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { InitialLayoutBuilder } from "@/modules/editor/page-layout/initial-layout-builder";
import { resolvePrintTarget } from "./print-control-helpers";
import { storage, buildStorageDir } from "@/modules/storage";
import { parsePubDateToDate } from "@/lib/pub-date";
import { join } from "node:path";
import type { PrintControlListQuery, PrintControlRow, PrintControlListResponse, AssignOutputRequest, PrintControlPreviewQuery, UnpressPageRequest, UnpressAdRequest } from "@paper-gen/dto";
import type { PageStatusValue } from "@paper-gen/dto";

const logger = createLogger("PrintControlService");

export class PrintControlService {
  getList = async (companyUid: string, query: PrintControlListQuery): Promise<PrintControlListResponse> => {
    const { mediaUid, pubDate, editionUid } = query;

    try {
      // Step 1: Find Publish by mediaUid + pubDate, scoped to companyUid
      const publish = await prisma.publish.findFirst({
        where: { mediaUid, pubDate, media: { companyUid } },
        select: { uid: true, mediaUid: true },
      });
      if (!publish) {
        throw new HttpError(404, "해당 매체·게재일의 출판 정보가 없습니다. 일일 계획을 먼저 생성해주세요.", "PUBLISH_NOT_FOUND");
      }

      // Step 2: Validate editionUid belongs to mediaUid
      const editionInfo = await prisma.editionInfo.findUnique({
        where: { uid: editionUid },
        select: { id: true, mediaUid: true },
      });
      if (!editionInfo || editionInfo.mediaUid !== mediaUid) {
        throw new HttpError(404, "판을 찾을 수 없습니다.", "NOT_FOUND");
      }
      const inputEditionId = editionInfo.id;

      // Step 3: Find all PagePlans for this publish, select needed fields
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

      // Build temp list from page plans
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

      // Step 4: For items with adInfoUid, batch-query PageLayoutAd to get adRegionUid per planUid
      const planUidsWithAdInfo = pagePlans.filter((p) => p.adInfoUid !== null).map((p) => p.uid);

      // Map: planUid -> { adRegionUid, adRegionName }[]
      const adRegionMap = new Map<string, { adRegionUid: string; adRegionName: string }[]>();

      if (planUidsWithAdInfo.length > 0) {
        const layoutAds = await prisma.pageLayoutAd.findMany({
          where: { planUid: { in: planUidsWithAdInfo } },
          select: { planUid: true, adRegionUid: true, adRegion: { select: { name: true } } },
        });

        // Group by planUid, deduplicate adRegionUids
        for (const ad of layoutAds) {
          const regions = adRegionMap.get(ad.planUid) ?? [];
          // Deduplicate by adRegionUid
          if (!regions.some((r) => r.adRegionUid === ad.adRegionUid)) {
            regions.push({ adRegionUid: ad.adRegionUid, adRegionName: ad.adRegion.name });
          }
          adRegionMap.set(ad.planUid, regions);
        }
      }

      // Expand temp items: replace items with adInfoUid by one per adRegionUid
      const expandedItems: TempItem[] = [];
      for (const item of tempItems) {
        if (item.adInfoUid !== null) {
          const regions = adRegionMap.get(item.pagePlanUid);
          if (regions && regions.length > 0) {
            for (const region of regions) {
              expandedItems.push({ ...item, adRegionUid: region.adRegionUid, adRegionName: region.adRegionName });
            }
          } else {
            expandedItems.push(item); // Keep single item with null adRegionUid
          }
        } else {
          expandedItems.push(item);
        }
      }

      // Step 5: Batch-query all PageLayouts for the expanded items' planUids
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
        },
      });

      // Group by planUid
      const layoutByPlanUid = new Map<string, typeof pageLayouts>();
      for (const layout of pageLayouts) {
        const arr = layoutByPlanUid.get(layout.planUid) ?? [];
        arr.push(layout);
        layoutByPlanUid.set(layout.planUid, arr);
      }

      // Step 6: For items with adRegionUid set, batch-query PageLayoutAds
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
          },
        });

        // Group by planUid + adRegionUid
        for (const ad of layoutAds) {
          const key = `${ad.planUid}_${ad.adRegionUid}`;
          const arr = layoutAdByPlanAndRegion.get(key) ?? [];
          arr.push(ad as unknown as LayoutAdRow);
          layoutAdByPlanAndRegion.set(key, arr);
        }
      }

      // Step 7 & 8: Determine print targets and build PrintControlRow items
      const items: PrintControlRow[] = [];

      for (const item of expandedItems) {
        // Find matched PageLayout for this item
        const layoutsForPlan = layoutByPlanUid.get(item.pagePlanUid) ?? [];
        // Filter to edition.id <= inputEditionId, pick highest
        const matchedLayout = layoutsForPlan
          .filter((l) => l.edition.id <= inputEditionId)
          .sort((a, b) => b.edition.id - a.edition.id)[0] ?? undefined;

        if (item.adRegionUid !== null) {
          // Item with ad region
          const key = `${item.pagePlanUid}_${item.adRegionUid}`;
          const adsForRegion = layoutAdByPlanAndRegion.get(key) ?? [];
          const matchedAd = adsForRegion
            .filter((a) => a.edition.id <= inputEditionId)
            .sort((a, b) => b.edition.id - a.edition.id)[0] ?? undefined;

          // Target if matchedAd editionUid === input editionUid OR matchedLayout editionUid === input editionUid
          const adMatch = matchedAd && matchedAd.editionUid === editionUid;
          const pageMatch = matchedLayout && matchedLayout.editionUid === editionUid;

          if (!adMatch && !pageMatch) continue; // Skip — not a target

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
            pageLayoutAdUid: matchedAd?.uid ?? null,
            adEditionUid: matchedAd?.editionUid ?? null,
            adStatus: (matchedAd?.status as PageStatusValue) ?? null,
            adPressedCount: matchedAd?.pressedCount ?? null,
            adPressedAt: (matchedAd?.status === "PRESS" && matchedAd?.pressedAt) ? matchedAd.pressedAt.toISOString() : null,
            adAt: null,
            pdfAt: null,
            psAt: null,
            sent: null,
            printable: (matchedLayout?.status === "PRESS" && matchedAd?.status === "PRESS"),
            outputInfoUid: null,
            outputInfoName: null,
            printControlVersion: null,
            highlight: false,
          });
        } else {
          // Item without ad region
          if (!matchedLayout || matchedLayout.editionUid !== editionUid) continue; // Skip — not a target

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
            pageLayoutAdUid: null,
            adEditionUid: null,
            adStatus: null,
            adPressedCount: null,
            adPressedAt: null,
            adAt: null,
            pdfAt: null,
            psAt: null,
            sent: null,
            printable: matchedLayout.status === "PRESS",
            outputInfoUid: null,
            outputInfoName: null,
            printControlVersion: null,
            highlight: false,
          });
        }
      }

      // Sort by page asc, then regionName asc
      items.sort((a, b) => a.page - b.page || a.regionName.localeCompare(b.regionName));

      // Step 9: Batch-query PrintControl rows for outputUid + version + pressedAt + pdfAt + psAt, then OutputInfo for names
      const printControls = await prisma.printControl.findMany({
        where: { publishUid: publish.uid, editionUid },
        select: { planUid: true, adRegionUid: true, outputUid: true, version: true, pressedAt: true, pdfAt: true, psAt: true },
      });

      type PrintControlInfo = { outputUid: string | null; version: number; pressedAt: Date; pdfAt: Date | null; psAt: Date | null };
      const outputUidSet = new Set<string>();
      const pcMap = new Map<string, PrintControlInfo>();
      for (const pc of printControls) {
        const key = pc.adRegionUid ? `${pc.planUid}_${pc.adRegionUid}` : pc.planUid;
        pcMap.set(key, { outputUid: pc.outputUid, version: pc.version, pressedAt: pc.pressedAt, pdfAt: pc.pdfAt, psAt: pc.psAt });
        if (pc.outputUid) outputUidSet.add(pc.outputUid);
      }

      const outputInfoNames = outputUidSet.size > 0
        ? await prisma.outputInfo.findMany({
            where: { uid: { in: [...outputUidSet] } },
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
        item.pdfAt = pcInfo?.pdfAt ? pcInfo.pdfAt.toISOString() : null;
        item.psAt = pcInfo?.psAt ? pcInfo.psAt.toISOString() : null;

        if (!item.printable) {
          item.highlight = false;
        } else if (!pcInfo) {
          item.highlight = true;
        } else {
          const pagePressedMs = item.pagePressedAt ? new Date(item.pagePressedAt).getTime() : 0;
          const adPressedMs = item.adPressedAt ? new Date(item.adPressedAt).getTime() : 0;
          const latestPressedMs = Math.max(pagePressedMs, adPressedMs);
          item.highlight = pcInfo.pressedAt.getTime() <= latestPressedMs;
        }
      }

      return { items };
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  };

  assignOutput = async (companyUid: string, dto: AssignOutputRequest): Promise<{ ok: boolean }> => {
    const { publishUid, planUid, editionUid, adRegionUid, outputInfoUid } = dto;

    if (outputInfoUid !== null) {
      const outputInfo = await prisma.outputInfo.findUnique({ where: { uid: outputInfoUid }, select: { companyUid: true } });
      if (!outputInfo || outputInfo.companyUid !== companyUid) {
        throw new HttpError(404, "출력 대상을 찾을 수 없습니다.", "NOT_FOUND");
      }
    }

    const target = await resolvePrintTarget(publishUid, planUid, editionUid, adRegionUid ?? null, companyUid);
    if (!target.printable) {
      throw new HttpError(409, "출력 가능한 상태가 아닙니다.", "NOT_PRINTABLE");
    }

    const plan = await prisma.pagePlan.findUnique({
      where: { uid: planUid },
      select: { publish: { select: { pubDate: true } } },
    });
    if (!plan) {
      throw new HttpError(404, "지면 계획을 찾을 수 없습니다.", "NOT_FOUND");
    }

    const existing = await prisma.printControl.findFirst({
      where: { publishUid, planUid, editionUid, adRegionUid: adRegionUid ?? null },
    });

    let printControlUid: string;
    let printControlVersion: number;
    const now = new Date();

    if (existing) {
      printControlVersion = existing.version + 1;
      await prisma.printControl.update({
        where: { uid: existing.uid },
        data: {
          outputUid: outputInfoUid,
          version: printControlVersion,
          status: "INIT",
          pressedAt: now,
          pdfAt: null,
          psAt: null,
        },
      });
      printControlUid = existing.uid;
    } else {
      printControlVersion = 1;
      const created = await prisma.printControl.create({
        data: {
          publishUid,
          planUid,
          editionUid,
          adRegionUid: adRegionUid ?? null,
          outputUid: outputInfoUid,
          version: printControlVersion,
          status: "INIT",
          pressedAt: now,
        },
      });
      printControlUid = created.uid;
    }

    const builder = new InitialLayoutBuilder(companyUid);
    const documentData = await builder.buildPreview(target.pageLayoutUid, target.pageLayoutAdUid);
    const pubDate = parsePubDateToDate(plan.publish.pubDate);
    const dir = buildStorageDir("print-control", companyUid, pubDate);
    const fileName = `${printControlUid}.${printControlVersion}.json`;
    await storage.writeRaw(join(dir, fileName), Buffer.from(JSON.stringify(documentData), "utf-8"));
    logger.log("PrintControl layout saved", { uid: printControlUid, version: printControlVersion, path: fileName });

    return { ok: true };
  };

  getPreview = async (companyUid: string, query: PrintControlPreviewQuery): Promise<Record<string, unknown>> => {
    const { publishUid, planUid, editionUid, adRegionUid } = query;
    const target = await resolvePrintTarget(publishUid, planUid, editionUid, adRegionUid ?? null, companyUid);
    const builder = new InitialLayoutBuilder(companyUid);
    return builder.buildPreview(target.pageLayoutUid, target.pageLayoutAdUid, target.pagePressed, target.adPressed);
  };

  unpressPage = async (companyUid: string, dto: UnpressPageRequest): Promise<{ ok: true }> => {
    const { pageLayoutUid } = dto;

    const entity = await prisma.pageLayout.findUnique({
      where: { uid: pageLayoutUid },
      select: {
        uid: true,
        status: true,
        isLock: true,
        plan: { select: { publish: { select: { media: { select: { companyUid: true } } } } } },
      },
    });

    if (!entity || entity.plan.publish.media.companyUid !== companyUid) {
      throw new HttpError(404, "지면 레이아웃을 찾을 수 없습니다.", "NOT_FOUND");
    }

    if (entity.status !== "PRESS") {
      throw new HttpError(409, "강판 상태가 아닙니다.", "NOT_PRESSED");
    }

    if (entity.isLock) {
      throw new HttpError(409, "편집 중인 항목은 강판해제할 수 없습니다.", "LOCKED");
    }

    await prisma.pageLayout.update({
      where: { uid: pageLayoutUid },
      data: { status: "EDIT" },
    });

    logger.log("PageLayout unpressed", { uid: pageLayoutUid });
    return { ok: true };
  };

  unpressAd = async (companyUid: string, dto: UnpressAdRequest): Promise<{ ok: true }> => {
    const { pageLayoutAdUid } = dto;

    const entity = await prisma.pageLayoutAd.findUnique({
      where: { uid: pageLayoutAdUid },
      select: {
        uid: true,
        status: true,
        isLock: true,
        plan: { select: { publish: { select: { media: { select: { companyUid: true } } } } } },
      },
    });

    if (!entity || entity.plan.publish.media.companyUid !== companyUid) {
      throw new HttpError(404, "광고 레이아웃을 찾을 수 없습니다.", "NOT_FOUND");
    }

    if (entity.status !== "PRESS") {
      throw new HttpError(409, "강판 상태가 아닙니다.", "NOT_PRESSED");
    }

    if (entity.isLock) {
      throw new HttpError(409, "편집 중인 항목은 강판해제할 수 없습니다.", "LOCKED");
    }

    await prisma.pageLayoutAd.update({
      where: { uid: pageLayoutAdUid },
      data: { status: "EDIT" },
    });

    logger.log("PageLayoutAd unpressed", { uid: pageLayoutAdUid });
    return { ok: true };
  };
}
