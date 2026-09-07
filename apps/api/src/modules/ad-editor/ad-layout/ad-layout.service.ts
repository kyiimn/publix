import { join } from "node:path";
import { prisma } from "@paper-gen/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { buildStorageDir } from "@paper-gen/storage";
import { ProofPrintPageType, ProofPrintStatus } from "@paper-gen/dto";
import { storage } from "@/lib/storage";
import { assertEditionOwnership, assertAdRegionOwnership } from "@/lib/scope-assertions";
import { InitialLayoutBuilder } from "@/modules/editor/page-layout/initial-layout-builder";
import type {
  AdLayoutListQuery,
  AdLayoutResponse,
  AdLayoutOpenResponse,
  PageStatusValue,
  CreateAdLayoutBatchRequest,
  SyncAdLayoutBatchRequest,
} from "@paper-gen/dto";

const logger = createLogger("AdLayoutService");

const DAILY_PLAN_INCLUDE = {
  edition: { select: { name: true, sort: true } },
  lockUser: { select: { name: true } },
  plan: {
    select: {
      page: true,
      pageName: true,
      sectionPage: true,
      colorType: true,
      regionUid: true,
      adInfoUid: true,
      adInfo: { select: { uid: true, name: true } },
      section: { select: { name: true } },
      region: { select: { name: true } },
      workerUser: { select: { name: true } },
      publish: { select: { pubDate: true, media: { select: { uid: true, name: true, companyUid: true, company: { select: { name: true } } } } } },
    },
  },
} as const;

type AdLayoutWithRelations = {
  uid: string;
  planUid: string;
  editionUid: string;
  adRegionUid: string;
  adUid: string | null;
  status: "INIT" | "EDIT" | "PRESS";
  isLock: boolean;
  lockUserUid: string | null;
  pressedCount: number;
  pressedAt: Date | null;
  updatedAt: Date | null;
  edition: { name: string; sort: number };
  lockUser: { name: string } | null;
  plan: {
    page: number;
    pageName: string;
    sectionPage: number;
    colorType: "CMYK" | "GRAY" | "RGB";
    regionUid: string;
    adInfoUid: string | null;
    adInfo: { uid: string; name: string } | null;
    section: { name: string };
    region: { name: string };
    workerUser: { name: string } | null;
    publish: { pubDate: string; media: { uid: string; name: string; companyUid: string; company: { name: string } } };
  };
  adRegion: { name: string };
};

const formatAdLayout = (pl: AdLayoutWithRelations): AdLayoutResponse => {
  const { edition, plan, lockUser, pressedAt, updatedAt, ...rest } = pl;
  return {
    ...rest,
    pressedAt: pressedAt ? pressedAt.toISOString() : null,
    updatedAt: updatedAt ? updatedAt.toISOString() : null,
    mediaUid: plan.publish.media.uid,
    mediaName: plan.publish.media.name,
    pubDate: plan.publish.pubDate,
    page: plan.page,
    pageName: plan.pageName,
    sectionName: plan.section.name,
    sectionPage: plan.sectionPage,
    regionUid: plan.regionUid,
    regionName: plan.region.name,
    colorType: plan.colorType,
    workerUserName: plan.workerUser?.name ?? null,
    lockUserUid: rest.lockUserUid,
    lockUserName: lockUser?.name ?? null,
    editionName: edition.name,
    editionSort: edition.sort,
    adRegionName: pl.adRegion.name,
    adInfoUid: plan.adInfoUid ?? null,
    adInfoName: plan.adInfo?.name ?? null,
  };
};

export class AdLayoutService {
  /**
   * List ad-layout items for a given media and date.
   *
   * Returns every existing PageLayoutAd row (PagePlan 1:N PageLayoutAd),
   * plus one synthetic INIT row for each (plan, edition) pair that has
   * zero PageLayoutAd rows — indicating "광고지역 미설정".
   */
  getAll = async (companyUid: string, query: AdLayoutListQuery): Promise<{ items: AdLayoutResponse[]; total: number }> => {
    const { mediaUid, pubDate } = query;

    const publish = await prisma.publish.findFirst({
      where: { mediaUid, pubDate, media: { companyUid } },
      select: { uid: true },
    });
    if (!publish) {
      throw new HttpError(404, "해당 매체·게재일의 출판 정보가 없습니다. 일일 계획을 먼저 생성해주세요.", "PUBLISH_NOT_FOUND");
    }

    const pagePlans = await prisma.pagePlan.findMany({
      where: {
        publishUid: publish.uid,
        publish: { media: { companyUid } },
        adInfoUid: { not: null },
      },
      orderBy: [{ page: "asc" }, { regionUid: "asc" }],
      include: {
        adInfo: { select: { uid: true, name: true } },
        section: { select: { name: true } },
        region: { select: { name: true } },
        workerUser: { select: { name: true } },
        publish: { select: { pubDate: true, media: { select: { uid: true, name: true } } } },
      },
    });

    const editions = await prisma.editionInfo.findMany({
      where: { mediaUid, isUse: true, media: { companyUid } },
      orderBy: [{ sort: "asc" }],
    });

    if (pagePlans.length === 0 || editions.length === 0) {
      return { items: [], total: 0 };
    }

    const planUids = pagePlans.map((dp) => dp.uid);
    const editionUids = editions.map((ed) => ed.uid);
    const existingLayouts = await prisma.pageLayoutAd.findMany({
      where: {
        planUid: { in: planUids },
        editionUid: { in: editionUids },
      },
      include: {
        ...DAILY_PLAN_INCLUDE,
        adRegion: { select: { name: true } },
      },
    });

    // Track which (planUid, editionUid) pairs have at least one PageLayoutAd
    const hasLayout = new Set<string>();
    const items: AdLayoutResponse[] = [];

    // Emit all existing PageLayoutAd rows
    for (const layout of existingLayouts) {
      hasLayout.add(`${layout.planUid}_${layout.editionUid}`);
      items.push(formatAdLayout(layout as unknown as AdLayoutWithRelations));
    }

    // For each (plan, edition) pair with zero PageLayoutAd rows,
    // emit one synthetic "광고지역 미설정" row
    for (const dp of pagePlans) {
      for (const ed of editions) {
        const key = `${dp.uid}_${ed.uid}`;
        if (!hasLayout.has(key)) {
          items.push({
            uid: "",
            planUid: dp.uid,
            editionUid: ed.uid,
            adRegionUid: null,
            status: "INIT",
            isLock: false,
            lockUserUid: null,
            lockUserName: null,
            pressedCount: 0,
            pressedAt: null,
            updatedAt: null,
            mediaUid: dp.publish.media.uid,
            mediaName: dp.publish.media.name,
            pubDate: dp.publish.pubDate,
            page: dp.page,
            pageName: dp.pageName,
            sectionName: dp.section.name,
            sectionPage: dp.sectionPage,
            regionUid: dp.regionUid,
            regionName: dp.region.name,
            colorType: dp.colorType,
            workerUserName: dp.workerUser?.name ?? null,
            editionName: ed.name,
            editionSort: ed.sort,
            adRegionName: null,
            adInfoUid: dp.adInfoUid ?? null,
            adInfoName: dp.adInfo?.name ?? null,
          });
        }
      }
    }

    items.sort(
      (a, b) =>
        a.page - b.page ||
        a.regionUid.localeCompare(b.regionUid) ||
        (a.adRegionUid ?? "").localeCompare(b.adRegionUid ?? ""),
    );

    return { items, total: items.length };
  };

  /**
   * Get a single ad-layout by uid.
   */
  getByUid = async (companyUid: string, uid: string): Promise<AdLayoutResponse> => {
    const entity = await prisma.pageLayoutAd.findUnique({
      where: { uid },
      include: {
        ...DAILY_PLAN_INCLUDE,
        adRegion: { select: { name: true } },
      },
    });

    if (!entity) {
      throw new HttpError(404, "AdLayout not found", "NOT_FOUND");
    }

    const plan = await prisma.pagePlan.findUnique({
      where: { uid: entity.planUid },
      select: { publish: { select: { media: { select: { companyUid: true } } } } },
    });
    if (!plan || plan.publish.media.companyUid !== companyUid) {
      throw new HttpError(404, "AdLayout not found", "NOT_FOUND");
    }

    return formatAdLayout(entity as unknown as AdLayoutWithRelations);
  };

  /**
   * Create a single PageLayoutAd row for a given PagePlan + Edition + AdRegion,
   * and build the initial ad-layout file.
   *
   * The layout file is generated via InitialLayoutBuilder (ad mode) and saved to
   * `ad-layout` storage at `/ad-layout/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.json`.
   *
   * @param companyUid - company scope
   * @param planUid - PagePlan uid
   * @param editionUid - EditionInfo uid
   * @param adRegionUid - AdRegionInfo uid
   * @param userUid - 작업 사용자 uid (createdUserUid 주입용)
   * @returns The created AdLayoutResponse
   * @throws HttpError 404 if PagePlan not found or outside company scope
   * @throws HttpError 409 if a PageLayoutAd already exists for this combination
   */
  create = async (companyUid: string, planUid: string, editionUid: string, adRegionUid: string, userUid: string): Promise<AdLayoutResponse> => {
    const plan = await prisma.pagePlan.findUnique({
      where: { uid: planUid },
      select: { publish: { select: { pubDate: true, media: { select: { companyUid: true } } } } },
    });
    if (!plan || plan.publish.media.companyUid !== companyUid) {
      throw new HttpError(404, "PagePlan not found", "NOT_FOUND");
    }

    await assertEditionOwnership(companyUid, editionUid);
    await assertAdRegionOwnership(companyUid, adRegionUid);

    const existing = await prisma.pageLayoutAd.findUnique({
      where: { planUid_editionUid_adRegionUid: { planUid, editionUid, adRegionUid } },
    });
    if (existing) {
      throw new HttpError(409, "이미 해당 판·광고지역의 광고 지면이 존재합니다.", "DUPLICATE_AD_LAYOUT");
    }

    try {
      const entity = await prisma.pageLayoutAd.create({
        data: {
          planUid,
          editionUid,
          adRegionUid,
          status: "EDIT",
          isLock: false,
          pressedCount: 0,
          pressedAt: null,
          createdUserUid: userUid,
        },
        include: {
          ...DAILY_PLAN_INCLUDE,
          adRegion: { select: { name: true } },
        },
      });

      const builder = new InitialLayoutBuilder(companyUid);
      const documentData = await builder.build(planUid, editionUid, "ad");
      const layoutBuffer = Buffer.from(JSON.stringify(documentData), "utf-8");
      const layoutDir = buildStorageDir("ad-layout", companyUid, { pubDate: plan.publish.pubDate });
      const layoutPath = join(layoutDir, `${entity.uid}.json`);
      await storage.writeRaw(layoutPath, layoutBuffer);
      logger.log("PageLayoutAd created with initial layout file", { uid: entity.uid, planUid, editionUid, adRegionUid, path: layoutPath });

      return formatAdLayout(entity as unknown as AdLayoutWithRelations);
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
  };

  /**
   * Batch-create PageLayoutAd rows for a given planUid + editionUid + adRegionUids[],
   * building an initial ad-layout file for each new row.
   *
   * Skips any (planUid, editionUid, adRegionUid) combination that already exists.
   * @param companyUid - company scope
   * @param dto - { planUid, editionUid, adRegionUids }
   * @param userUid - 작업 사용자 uid (createdUserUid 주입용)
   * @returns array of created AdLayoutResponse items
   * @throws HttpError 404 if PagePlan not found or outside company scope
   * @throws HttpError 409 if all adRegionUids already exist
   */
  createBatch = async (companyUid: string, dto: CreateAdLayoutBatchRequest, userUid: string): Promise<AdLayoutResponse[]> => {
    const { planUid, editionUid, adRegionUids } = dto;

    const plan = await prisma.pagePlan.findUnique({
      where: { uid: planUid },
      select: { publish: { select: { pubDate: true, media: { select: { companyUid: true } } } } },
    });
    if (!plan || plan.publish.media.companyUid !== companyUid) {
      throw new HttpError(404, "PagePlan not found", "NOT_FOUND");
    }

    await assertEditionOwnership(companyUid, editionUid);
    for (const adRegionUid of adRegionUids) {
      await assertAdRegionOwnership(companyUid, adRegionUid);
    }

    const existing = await prisma.pageLayoutAd.findMany({
      where: {
        planUid,
        editionUid,
        adRegionUid: { in: adRegionUids },
      },
      select: { adRegionUid: true },
    });
    const existingRegionUids = new Set(existing.map((e) => e.adRegionUid));
    const newUids = adRegionUids.filter((uid) => !existingRegionUids.has(uid));

    if (newUids.length === 0) {
      throw new HttpError(409, "선택한 광고지역이 모두 이미 존재합니다.", "DUPLICATE_AD_LAYOUT");
    }

    const builder = new InitialLayoutBuilder(companyUid);
    const documentData = await builder.build(planUid, editionUid, "ad");
    const layoutBuffer = Buffer.from(JSON.stringify(documentData), "utf-8");

    const results: AdLayoutResponse[] = [];
    for (const adRegionUid of newUids) {
      const entity = await prisma.pageLayoutAd.create({
        data: {
          planUid,
          editionUid,
          adRegionUid,
          status: "EDIT",
          isLock: false,
          pressedCount: 0,
          pressedAt: null,
          createdUserUid: userUid,
        },
        include: {
          ...DAILY_PLAN_INCLUDE,
          adRegion: { select: { name: true } },
        },
      });

      const layoutDir = buildStorageDir("ad-layout", companyUid, { pubDate: plan.publish.pubDate });
      const layoutPath = join(layoutDir, `${entity.uid}.json`);
      await storage.writeRaw(layoutPath, layoutBuffer);

      logger.log("PageLayoutAd batch-created with initial layout file", { uid: entity.uid, planUid, editionUid, adRegionUid, path: layoutPath });
      results.push(formatAdLayout(entity as unknown as AdLayoutWithRelations));
    }

    return results;
  };

  /**
   * Replace the set of PageLayoutAd rows for a (planUid, editionUid) pair so it
   * matches the desired `adRegionUids`.
   *
   * - Existing rows whose `adRegionUid` is NOT in the desired set are deleted,
   *   and their layout files removed from storage.
   * - Desired uids that do not yet have a row are created, with a fresh layout
   *   file written to storage.
   * - Rows whose `adRegionUid` is already present are left untouched.
   *
   * @param companyUid - company scope
   * @param dto - { planUid, editionUid, adRegionUids }
   * @param userUid - 작업 사용자 uid (createdUserUid 주입용)
   * @returns the resulting PageLayoutAd rows for this (planUid, editionUid)
   * @throws HttpError 404 if PagePlan not found or outside company scope
   */
  syncBatch = async (companyUid: string, dto: SyncAdLayoutBatchRequest, userUid: string): Promise<AdLayoutResponse[]> => {
    const { planUid, editionUid, adRegionUids } = dto;

    const plan = await prisma.pagePlan.findUnique({
      where: { uid: planUid },
      select: { publish: { select: { pubDate: true, media: { select: { companyUid: true } } } } },
    });
    if (!plan || plan.publish.media.companyUid !== companyUid) {
      throw new HttpError(404, "PagePlan not found", "NOT_FOUND");
    }

    await assertEditionOwnership(companyUid, editionUid);
    for (const adRegionUid of adRegionUids) {
      await assertAdRegionOwnership(companyUid, adRegionUid);
    }

    const existing = await prisma.pageLayoutAd.findMany({
      where: { planUid, editionUid },
      include: {
        ...DAILY_PLAN_INCLUDE,
        adRegion: { select: { name: true } },
      },
    });

    const desiredUids = new Set(adRegionUids);
    const existingByRegion = new Map(existing.map((row) => [row.adRegionUid, row]));

    const toDelete = existing.filter((row) => !desiredUids.has(row.adRegionUid));
    const toCreate = adRegionUids.filter((uid) => !existingByRegion.has(uid));

    const layoutDir = buildStorageDir("ad-layout", companyUid, { pubDate: plan.publish.pubDate });

    for (const row of toDelete) {
      await prisma.pageLayoutAd.delete({ where: { uid: row.uid } });
      const layoutPath = join(layoutDir, `${row.uid}.json`);
      await storage.delete(layoutPath);
      logger.log("PageLayoutAd deleted during sync", { uid: row.uid, planUid, editionUid, adRegionUid: row.adRegionUid, path: layoutPath });
    }

    const builder = new InitialLayoutBuilder(companyUid);
    const documentData = toCreate.length > 0 ? await builder.build(planUid, editionUid, "ad") : null;
    const layoutBuffer = documentData ? Buffer.from(JSON.stringify(documentData), "utf-8") : null;

    const created: AdLayoutResponse[] = [];
    for (const adRegionUid of toCreate) {
      const entity = await prisma.pageLayoutAd.create({
        data: {
          planUid,
          editionUid,
          adRegionUid,
          status: "EDIT",
          isLock: false,
          pressedCount: 0,
          pressedAt: null,
          createdUserUid: userUid,
        },
        include: {
          ...DAILY_PLAN_INCLUDE,
          adRegion: { select: { name: true } },
        },
      });

      const layoutPath = join(layoutDir, `${entity.uid}.json`);
      await storage.writeRaw(layoutPath, layoutBuffer!);
      logger.log("PageLayoutAd created during sync", { uid: entity.uid, planUid, editionUid, adRegionUid, path: layoutPath });
      created.push(formatAdLayout(entity as unknown as AdLayoutWithRelations));
    }

    const kept = existing
      .filter((row) => desiredUids.has(row.adRegionUid))
      .map((row) => formatAdLayout(row as unknown as AdLayoutWithRelations));

    return [...kept, ...created];
  };

  /**
   * Open an ad-layout for editing.
   *
   * All statuses load the existing layout file from `ad-layout` storage.
   * INIT rows are upgraded to EDIT; EDIT/PRESS rows keep their status.
   * @param companyUid - company scope
   * @param uid - PageLayoutAd uid
   * @param userUid - user opening the layout
   * @returns The layout uid, status, and document data
   * @throws HttpError 404 if not found or outside company scope
   * @throws HttpError 409 if locked by another user (non-PRESS)
   * @throws HttpError 500 if layout file is missing from storage
   */
  open = async (companyUid: string, uid: string, userUid: string): Promise<AdLayoutOpenResponse> => {
    const entity = await prisma.pageLayoutAd.findUnique({
      where: { uid },
      select: {
        uid: true,
        status: true,
        isLock: true,
        pressedCount: true,
        pressedAt: true,
        updatedAt: true,
        plan: {
          select: {
            publish: { select: { pubDate: true, media: { select: { companyUid: true } } } },
          },
        },
      },
    });

    if (!entity || entity.plan.publish.media.companyUid !== companyUid) {
      throw new HttpError(404, "AdLayout not found", "NOT_FOUND");
    }

    const isPress = entity.status === "PRESS";

    if (entity.isLock && !isPress) {
      throw new HttpError(409, "AdLayout is locked by another user", "AD_LAYOUT_LOCKED");
    }

    const layoutDir = buildStorageDir("ad-layout", companyUid, { pubDate: entity.plan.publish.pubDate });
    const layoutPath = join(layoutDir, `${entity.uid}.json`);

    let documentData: Record<string, unknown>;
    try {
      const buffer = await storage.read(layoutPath);
      documentData = JSON.parse(buffer.toString("utf-8")) as Record<string, unknown>;
    } catch {
      logger.error("Ad layout file not found on storage", { uid, path: layoutPath });
      throw new HttpError(500, "광고 지면 파일을 읽을 수 없습니다.", "LAYOUT_FILE_MISSING");
    }

    if (entity.status === "INIT") {
      const updated = await prisma.pageLayoutAd.update({
        where: { uid },
        data: { status: "EDIT", isLock: true, lockUserUid: userUid, updatedAt: entity.updatedAt },
      });

      return {
        uid: updated.uid,
        status: updated.status,
        pressedCount: updated.pressedCount,
        pressedAt: updated.pressedAt ? updated.pressedAt.toISOString() : null,
        documentData,
      };
    }

    if (!isPress) {
      await prisma.pageLayoutAd.updateMany({
        where: { uid },
        data: { isLock: true, lockUserUid: userUid, updatedAt: entity.updatedAt },
      });
    }

    return {
      uid: entity.uid,
      status: entity.status as PageStatusValue,
      pressedCount: entity.pressedCount,
      pressedAt: entity.pressedAt ? entity.pressedAt.toISOString() : null,
      documentData,
    };
  };

  /**
   * Close an ad-layout, releasing its lock.
   */
  close = async (companyUid: string, uid: string, userUid: string): Promise<void> => {
    const entity = await prisma.pageLayoutAd.findUnique({
      where: { uid },
      select: { isLock: true, updatedAt: true, plan: { select: { publish: { select: { media: { select: { companyUid: true } } } } } } },
    });

    if (!entity || entity.plan.publish.media.companyUid !== companyUid) {
      throw new HttpError(404, "AdLayout not found", "NOT_FOUND");
    }

    if (!entity.isLock) return;

    await prisma.pageLayoutAd.updateMany({
      where: { uid },
      data: { isLock: false, lockUserUid: null, updatedAt: entity.updatedAt },
    });
    logger.log("AdLayout closed and unlocked", { uid, userUid });
  };

  unlock = async (companyUid: string, uid: string, userUid: string, isAdmin: boolean): Promise<void> => {
    const entity = await prisma.pageLayoutAd.findUnique({
      where: { uid },
      select: { isLock: true, lockUserUid: true, updatedAt: true, plan: { select: { publish: { select: { media: { select: { companyUid: true } } } } } } },
    });

    if (!entity) {
      throw new HttpError(404, "AdLayout not found", "NOT_FOUND");
    }

    if (entity.plan.publish.media.companyUid !== companyUid) {
      throw new HttpError(404, "AdLayout not found", "NOT_FOUND");
    }

    if (!entity.isLock) return;

    if (!isAdmin && entity.lockUserUid !== userUid) {
      throw new HttpError(409, "잠근 사용자만 잠금 해제할 수 있습니다.", "LOCKED_BY_OTHER");
    }

    await prisma.pageLayoutAd.updateMany({
      where: { uid },
      data: { isLock: false, lockUserUid: null, updatedAt: entity.updatedAt },
    });
    logger.log("AdLayout unlocked", { uid, userUid, isAdmin });
  };

  /**
   * Save the current document data to storage, incrementing the version.
   * Optionally persists `adUid` (symbolic — extracted from the placed ad box).
   */
  save = async (
    companyUid: string,
    uid: string,
    userUid: string,
    documentData: Record<string, unknown>,
    adUid?: string,
  ): Promise<AdLayoutOpenResponse> => {
    return this._saveToStorage(companyUid, uid, userUid, documentData, undefined, adUid);
  };

  /**
   * Save and set status to PRESS.
   * Optionally persists `adUid` (symbolic — extracted from the placed ad box).
   */
  press = async (
    companyUid: string,
    uid: string,
    userUid: string,
    documentData: Record<string, unknown>,
    adUid?: string,
  ): Promise<AdLayoutOpenResponse> => {
    return this._saveToStorage(companyUid, uid, userUid, documentData, "PRESS", adUid);
  };

  /**
   * Set status to EDIT without saving document data.
   */
  unpress = async (
    companyUid: string,
    uid: string,
    userUid: string,
  ): Promise<AdLayoutOpenResponse> => {
    const entity = await prisma.pageLayoutAd.findUnique({
      where: { uid },
      select: {
        uid: true,
        status: true,
        plan: {
          select: {
            publish: { select: { pubDate: true, media: { select: { companyUid: true } } } },
          },
        },
      },
    });

    if (!entity || entity.plan.publish.media.companyUid !== companyUid) {
      throw new HttpError(404, "AdLayout not found", "NOT_FOUND");
    }

    const updated = await prisma.pageLayoutAd.update({
      where: { uid },
      data: { status: "EDIT", isLock: true, lockUserUid: userUid, updatedUserUid: userUid },
    });

    const layoutDir = buildStorageDir("ad-layout", companyUid, { pubDate: entity.plan.publish.pubDate });
    const layoutPath = join(layoutDir, `${entity.uid}.json`);

    let documentData: Record<string, unknown>;
    try {
      const buffer = await storage.read(layoutPath);
      documentData = JSON.parse(buffer.toString("utf-8")) as Record<string, unknown>;
    } catch {
      logger.error("Ad layout file not found on storage", { uid, path: layoutPath });
      throw new HttpError(500, "광고 지면 파일을 읽을 수 없습니다.", "LAYOUT_FILE_MISSING");
    }

    return {
      uid: updated.uid,
      status: updated.status,
      pressedCount: updated.pressedCount,
      pressedAt: updated.pressedAt ? updated.pressedAt.toISOString() : null,
      documentData,
    };
  };

  /**
   * Copy the current ad-layout to a different edition.
   * @param companyUid - company scope
   * @param sourceUid - source PageLayoutAd uid
   * @param targetEditionUid - target EditionInfo uid
   * @param userUid - user performing the copy
   * @param documentData - layout data to copy
   * @returns The new layout uid, status, and document data
   * @throws HttpError 404 if source not found or outside company scope
   * @throws HttpError 409 if target combination already exists
   */
  copyToEdition = async (
    companyUid: string,
    sourceUid: string,
    targetEditionUid: string,
    userUid: string,
    documentData: Record<string, unknown>,
  ): Promise<AdLayoutOpenResponse> => {
    const source = await prisma.pageLayoutAd.findUnique({
      where: { uid: sourceUid },
      select: {
        planUid: true,
        adRegionUid: true,
        plan: {
          select: {
            publish: { select: { pubDate: true, media: { select: { companyUid: true } } } },
          },
        },
      },
    });

    if (!source || source.plan.publish.media.companyUid !== companyUid) {
      throw new HttpError(404, "AdLayout not found", "NOT_FOUND");
    }

    await assertEditionOwnership(companyUid, targetEditionUid);

    const existing = await prisma.pageLayoutAd.findUnique({
      where: { planUid_editionUid_adRegionUid: { planUid: source.planUid, editionUid: targetEditionUid, adRegionUid: source.adRegionUid } },
    });
    if (existing) {
      throw new HttpError(409, "이미 해당 판·광고지역의 광고 지면이 존재합니다.", "DUPLICATE_AD_LAYOUT");
    }

    const created = await prisma.pageLayoutAd.create({
      data: {
        planUid: source.planUid,
        editionUid: targetEditionUid,
        adRegionUid: source.adRegionUid,
        status: "EDIT",
        isLock: false,
        pressedCount: 0,
        pressedAt: null,
        createdUserUid: userUid,
      },
    });

    const layoutBuffer = Buffer.from(JSON.stringify(documentData), "utf-8");
    const layoutDir = buildStorageDir("ad-layout", companyUid, { pubDate: source.plan.publish.pubDate });
    const layoutPath = join(layoutDir, `${created.uid}.json`);
    await storage.writeRaw(layoutPath, layoutBuffer);
    logger.log("Ad layout copied to edition", { sourceUid, newUid: created.uid, editionUid: targetEditionUid, path: layoutPath });

    return {
      uid: created.uid,
      status: created.status,
      pressedCount: created.pressedCount,
      pressedAt: created.pressedAt ? created.pressedAt.toISOString() : null,
      documentData,
    };
  };

  /**
   * 광고 지면 교정출력을 요청한다. PAGE_LAYOUT_AD 타입의 ProofPrintControl을 생성하고
   * 지면 데이터 스냅샷을 스토리지에 저장한다.
   * 프린터가 해당 지면의 매체에 속하고 사용중(isUse=true)인지 검증하며,
   * 스냅샷은 ProofPrintControl 생성일시 기준
   * `proof-print/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.json` 경로에 저장된다.
   *
   * @param companyUid - Company scope from JWT
   * @param uid - PageLayoutAd uid (교정 대상 광고 지면)
   * @param userUid - Acting user uid (printedUserUid)
   * @param dto - proof 요청 (printerUid, documentData)
   * @returns 생성된 ProofPrintControl uid와 저장된 스냅샷 파일의 상대 경로
   * @throws HttpError 404 if layout or printer not found or outside company scope
   * @throws HttpError 409 if printer is not in use
   */
  proof = async (
    companyUid: string,
    uid: string,
    userUid: string,
    dto: { printerUid: string; documentData: Record<string, unknown> },
  ): Promise<{ controlUid: string; snapshotPath: string }> => {
    const entity = await prisma.pageLayoutAd.findUnique({
      where: { uid },
      select: {
        uid: true,
        plan: {
          select: {
            publish: { select: { mediaUid: true, media: { select: { companyUid: true } } } },
          },
        },
      },
    });

    if (!entity || entity.plan.publish.media.companyUid !== companyUid) {
      throw new HttpError(404, "AdLayout not found", "NOT_FOUND");
    }

    const printer = await prisma.printerInfo.findUnique({
      where: { uid: dto.printerUid },
      select: { uid: true, mediaUid: true, isUse: true },
    });
    if (!printer || printer.mediaUid !== entity.plan.publish.mediaUid) {
      throw new HttpError(404, "Printer not found for this media", "NOT_FOUND");
    }
    if (!printer.isUse) {
      throw new HttpError(409, "Printer is not in use", "PRINTER_NOT_IN_USE");
    }

    const control = await prisma.proofPrintControl.create({
      data: {
        mediaUid: entity.plan.publish.mediaUid,
        printerUid: dto.printerUid,
        pageType: ProofPrintPageType.PAGE_LAYOUT_AD,
        targetUid: entity.uid,
        status: ProofPrintStatus.INIT,
        printedUserUid: userUid,
      },
    });

    const snapshotPath = await storage.save(
      "proof-print",
      companyUid,
      control.uid,
      Buffer.from(JSON.stringify(dto.documentData), "utf-8"),
      "json",
      { createdAt: control.createdAt },
    );
    logger.log("ProofPrintControl created (ad)", { layoutUid: uid, printerUid: dto.printerUid, controlUid: control.uid, snapshotPath });
    return { controlUid: control.uid, snapshotPath };
  };

  /**
   * Internal helper: save document data to storage and update DB.
   */
  private _saveToStorage = async (
    companyUid: string,
    uid: string,
    userUid: string,
    documentData: Record<string, unknown>,
    newStatus: "PRESS" | undefined,
    adUid?: string,
  ): Promise<AdLayoutOpenResponse> => {
    const entity = await prisma.pageLayoutAd.findUnique({
      where: { uid },
      select: {
        uid: true,
        status: true,
        isLock: true,
        lockUserUid: true,
        plan: {
          select: {
            publish: { select: { pubDate: true, media: { select: { companyUid: true } } } },
          },
        },
      },
    });

    if (!entity || entity.plan.publish.media.companyUid !== companyUid) {
      throw new HttpError(404, "AdLayout not found", "NOT_FOUND");
    }

    if (!entity.isLock || entity.lockUserUid !== userUid) {
      throw new HttpError(409, "AdLayout is not locked by you", "AD_LAYOUT_NOT_LOCKED");
    }

    const layoutBuffer = Buffer.from(JSON.stringify(documentData), "utf-8");

    const updated = await prisma.pageLayoutAd.update({
      where: { uid },
      data: {
        ...(newStatus ? { status: newStatus } : {}),
        ...(adUid !== undefined ? { adUid } : {}),
        updatedUserUid: userUid,
        ...(newStatus === "PRESS" ? { isLock: false, lockUserUid: null, pressedCount: { increment: 1 }, pressedAt: new Date() } : {}),
      },
    });

    const layoutDir = buildStorageDir("ad-layout", companyUid, { pubDate: entity.plan.publish.pubDate });
    const layoutPath = join(layoutDir, `${uid}.json`);
    await storage.writeRaw(layoutPath, layoutBuffer);
    logger.log("Ad layout file saved", { uid, status: updated.status, path: layoutPath, adUid });

    return {
      uid: updated.uid,
      status: updated.status,
      pressedCount: updated.pressedCount,
      pressedAt: updated.pressedAt ? updated.pressedAt.toISOString() : null,
      documentData,
    };
  };
}