import { join } from "node:path";
import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { parsePubDateToDate } from "@/lib/pub-date";
import { storage, buildStorageDir } from "@/modules/storage";
import { InitialLayoutBuilder } from "./initial-layout-builder";
import type { PageLayoutListQuery, PageLayoutResponse, PageLayoutOpenResponse, PageStatusValue, CreateNewPageLayoutRequest } from "@paper-gen/dto";

const logger = createLogger("PageLayoutService");

const DAILY_PLAN_INCLUDE = {
  edition: { select: { id: true, name: true, sort: true } },
  lockUser: { select: { name: true } },
  plan: {
    select: {
      page: true,
      pageName: true,
      sectionPage: true,
      colorType: true,
      regionUid: true,
      section: { select: { name: true } },
      region: { select: { name: true } },
      workerUser: { select: { name: true } },
      media: { select: { name: true } },
      adInfo: { select: { name: true } },
    },
  },
} as const;

type PageLayoutWithRelations = {
  uid: string;
  version: number;
  planUid: string;
  editionUid: string;
  status: "INIT" | "EDIT" | "PRESS";
  isLock: boolean;
  lockUserUid: string | null;
  updatedAt: Date | null;
  edition: { id: number; name: string; sort: number };
  lockUser: { name: string } | null;
  plan: {
    page: number;
    pageName: string;
    sectionPage: number;
    colorType: "CMYK" | "GRAY" | "RGB";
    regionUid: string;
    section: { name: string };
    region: { name: string };
    workerUser: { name: string } | null;
    media: { name: string };
    adInfo: { name: string } | null;
  };
};

const formatPageLayout = (pl: PageLayoutWithRelations): PageLayoutResponse => {
  const { edition, plan, lockUser, updatedAt, ...rest } = pl;
  return {
    ...rest,
    updatedAt: updatedAt ? updatedAt.toISOString() : null,
    mediaName: plan.media.name,
    page: plan.page,
    pageName: plan.pageName,
    sectionName: plan.section.name,
    sectionPage: plan.sectionPage,
    regionUid: plan.regionUid,
    regionName: plan.region.name,
    colorType: plan.colorType,
    adInfoName: plan.adInfo?.name ?? null,
    workerUserName: plan.workerUser?.name ?? null,
    lockUserName: lockUser?.name ?? null,
    editionId: edition.id,
    editionName: edition.name,
    editionSort: edition.sort,
  };
};

export class PageLayoutService {
  /**
   * List page layouts for a given media and date.
   *
   * Cross-joins DailyPlan × EditionInfo. For each pair, returns the
   * existing PageLayout row if present, or a synthetic INIT item
   * (uid="", version=0, updatedAt=null) if no PageLayout exists yet.
   * No rows are created in the database.
   *
   * @param companyUid - Company scope from JWT
   * @param query - Must contain mediaUid + pubDate
   * @returns List of page-layout items with denormalised plan/edition fields
   * @throws HttpError 404 if no publish exists for the given media+date
   */
  getAll = async (companyUid: string, query: PageLayoutListQuery): Promise<{ items: PageLayoutResponse[]; total: number }> => {
    const { mediaUid, pubDate } = query;

    const publish = await prisma.publish.findFirst({
      where: { mediaUid, pubDate },
      select: { uid: true },
    });
    if (!publish) {
      throw new HttpError(404, "해당 매체·게재일의 출판 정보가 없습니다. 일일 계획을 먼저 생성해주세요.", "PUBLISH_NOT_FOUND");
    }

    const dailyPlans = await prisma.dailyPlan.findMany({
      where: { publishUid: publish.uid, media: { companyUid } },
      orderBy: [{ page: "asc" }, { regionUid: "asc" }],
      include: {
        section: { select: { name: true } },
        region: { select: { name: true } },
        workerUser: { select: { name: true } },
        media: { select: { name: true } },
        adInfo: { select: { name: true } },
      },
    });

    const editions = await prisma.editionInfo.findMany({
      where: { mediaUid, isUse: true },
      orderBy: [{ sort: "asc" }],
    });

    if (dailyPlans.length === 0 || editions.length === 0) {
      return { items: [], total: 0 };
    }

    const planUids = dailyPlans.map((dp) => dp.uid);
    const existingLayouts = await prisma.pageLayout.findMany({
      where: { planUid: { in: planUids } },
      include: DAILY_PLAN_INCLUDE,
    });

    const layoutMap = new Map<string, PageLayoutWithRelations>();
    for (const layout of existingLayouts) {
      layoutMap.set(`${layout.planUid}_${layout.editionUid}`, layout as unknown as PageLayoutWithRelations);
    }

    const items: PageLayoutResponse[] = [];
    for (const dp of dailyPlans) {
      for (const ed of editions) {
        const key = `${dp.uid}_${ed.uid}`;
        const layout = layoutMap.get(key);
        if (layout) {
          items.push(formatPageLayout(layout));
        } else {
          items.push(formatPageLayout({
            uid: "",
            version: 0,
            planUid: dp.uid,
            editionUid: ed.uid,
            status: "INIT",
            isLock: false,
            lockUserUid: null,
            updatedAt: null,
            edition: { id: ed.id, name: ed.name, sort: ed.sort },
            lockUser: null,
            plan: {
              page: dp.page,
              pageName: dp.pageName,
              sectionPage: dp.sectionPage,
              colorType: dp.colorType,
              regionUid: dp.regionUid,
              section: { name: dp.section.name },
              region: { name: dp.region.name },
              workerUser: dp.workerUser ? { name: dp.workerUser.name } : null,
              media: { name: dp.media.name },
              adInfo: dp.adInfo ? { name: dp.adInfo.name } : null,
            },
          }));
        }
      }
    }

    items.sort((a, b) => a.page - b.page || a.regionUid.localeCompare(b.regionUid));

    return { items, total: items.length };
  };

  /**
   * Get a single page layout by uid.
   *
   * @param companyUid - Company scope from JWT
   * @param uid - PageLayout uid
   * @returns The page layout with denormalised plan/edition fields
   * @throws HttpError 404 if not found or not in company scope
   */
  getByUid = async (companyUid: string, uid: string): Promise<PageLayoutResponse> => {
    const entity = await prisma.pageLayout.findUnique({
      where: { uid },
      include: DAILY_PLAN_INCLUDE,
    });

    if (!entity) {
      throw new HttpError(404, "PageLayout not found", "NOT_FOUND");
    }

    // Verify company scope through DailyPlan → Media relation.
    const plan = await prisma.dailyPlan.findUnique({
      where: { uid: entity.planUid },
      select: { media: { select: { companyUid: true } } },
    });
    if (!plan || plan.media.companyUid !== companyUid) {
      throw new HttpError(404, "PageLayout not found", "NOT_FOUND");
    }

    return formatPageLayout(entity as unknown as PageLayoutWithRelations);
  };

  /**
   * Create a single PageLayout row for a given DailyPlan + Edition.
   *
   * Used by the "새 지면 만들기" flow to explicitly create a PageLayout
   * for the edition selected in the dialog, rather than waiting for the
   * auto-create-on-list behavior.
   *
   * @param companyUid - Company scope from JWT
   * @param planUid - DailyPlan uid
   * @param editionUid - EditionInfo uid
   * @returns The created PageLayout with denormalised fields
   * @throws HttpError 404 if the DailyPlan is not found or out of scope
   * @throws HttpError 409 if a PageLayout already exists for this plan+edition
   */
  create = async (companyUid: string, planUid: string, editionUid: string): Promise<PageLayoutResponse> => {
    const plan = await prisma.dailyPlan.findUnique({
      where: { uid: planUid },
      select: { media: { select: { companyUid: true } } },
    });
    if (!plan || plan.media.companyUid !== companyUid) {
      throw new HttpError(404, "DailyPlan not found", "NOT_FOUND");
    }

    const existing = await prisma.pageLayout.findUnique({
      where: { planUid_editionUid: { planUid, editionUid } },
    });
    if (existing) {
      throw new HttpError(409, "이미 해당 판의 지면이 존재합니다.", "DUPLICATE_PAGE_LAYOUT");
    }

    try {
      const entity = await prisma.pageLayout.create({
        data: {
          planUid,
          editionUid,
          status: "INIT",
          isLock: false,
        },
        include: DAILY_PLAN_INCLUDE,
      });
      logger.log("PageLayout created", { uid: entity.uid, planUid, editionUid });
      return formatPageLayout(entity as unknown as PageLayoutWithRelations);
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
  };

  /**
   * Create a new DailyPlan only (no PageLayout row).
   *
   * Used by the editor's "새 지면 만들기" flow. Injects the acting user's
   * uid as `workerUserUid` on the DailyPlan. The PageLayout row is created
   * lazily when the user opens the page from the list dialog.
   *
   * @param companyUid - Company scope from JWT
   * @param userUid - Acting user uid (injected as `workerUserUid`)
   * @param dto - Form data from the NewPageLayoutDialog
   * @returns The created DailyPlan's uid
   * @throws HttpError 409 if a DailyPlan already exists for the same publish+media+section+region+page
   */
  createNewPage = async (_companyUid: string, userUid: string, dto: CreateNewPageLayoutRequest): Promise<{ uid: string }> => {
    try {
      const plan = await prisma.dailyPlan.create({
        data: {
          mediaUid: dto.mediaUid,
          publishUid: dto.publishUid,
          sectionUid: dto.sectionUid,
          regionUid: dto.regionUid,
          pageStructUid: dto.pageStructUid,
          pageName: dto.pageName,
          page: dto.page,
          sectionPage: dto.sectionPage,
          colorType: dto.colorType,
          workerUserUid: userUid,
          ...(dto.adInfoUid !== undefined && { adInfoUid: dto.adInfoUid }),
          ...(dto.pageHeaderUid !== undefined && { pageHeaderUid: dto.pageHeaderUid }),
          ...(dto.pageTemplateUid !== undefined && { pageTemplateUid: dto.pageTemplateUid }),
        },
      });

      logger.log("New daily plan created from editor", { planUid: plan.uid });
      return { uid: plan.uid };
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
  };

  /**
   * Copy the current layout to a different edition.
   *
   * Creates a new PageLayout row for the target edition using the same
   * DailyPlan, saves the provided documentData as the initial layout file,
   * and returns the new layout's uid and data. The caller is responsible
   * for closing the source layout.
   *
   * @param companyUid - Company scope from JWT
   * @param sourceUid - Source PageLayout uid (the layout being copied from)
   * @param targetEditionUid - Target EditionInfo uid
   * @param userUid - Acting user uid
   * @param documentData - Document data to copy into the new layout
   * @returns The new layout's uid, version, status, and document data
   * @throws HttpError 404 if the source layout is not found or out of scope
   * @throws HttpError 409 if a layout already exists for the target edition
   */
  copyToEdition = async (
    companyUid: string,
    sourceUid: string,
    targetEditionUid: string,
    userUid: string,
    documentData: Record<string, unknown>,
  ): Promise<PageLayoutOpenResponse> => {
    const source = await prisma.pageLayout.findUnique({
      where: { uid: sourceUid },
      select: {
        planUid: true,
        plan: {
          select: {
            media: { select: { companyUid: true } },
            publish: { select: { pubDate: true } },
          },
        },
      },
    });

    if (!source || source.plan.media.companyUid !== companyUid) {
      throw new HttpError(404, "PageLayout not found", "NOT_FOUND");
    }

    const existing = await prisma.pageLayout.findUnique({
      where: { planUid_editionUid: { planUid: source.planUid, editionUid: targetEditionUid } },
    });
    if (existing) {
      throw new HttpError(409, "이미 해당 판의 지면이 존재합니다.", "DUPLICATE_PAGE_LAYOUT");
    }

    const created = await prisma.pageLayout.create({
      data: {
        planUid: source.planUid,
        editionUid: targetEditionUid,
        status: "EDIT",
        isLock: false,
        createdUserUid: userUid,
      },
    });

    const pubDate = parsePubDateToDate(source.plan.publish.pubDate);
    const layoutBuffer = Buffer.from(JSON.stringify(documentData), "utf-8");
    const layoutDir = buildStorageDir("layout", companyUid, pubDate);
    const layoutPath = join(layoutDir, `${created.uid}.${created.version}.json`);
    await storage.writeRaw(layoutPath, layoutBuffer);
    logger.log("Layout copied to edition", { sourceUid, newUid: created.uid, editionUid: targetEditionUid, path: layoutPath });

    return {
      uid: created.uid,
      version: created.version,
      status: created.status,
      documentData,
    };
  };

  /**
   * Open a page layout for editing.
   *
   * - `INIT` rows are upgraded to `EDIT`: an initial layout file is generated
   *   from the DailyPlan's `pageHeaderUid` (preferred) or `pageTemplateUid`,
   *   saved to storage at `layout/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{version}.json`,
   *   and the status is updated to `EDIT`.
   * - `EDIT`/`PRESS` rows load the existing layout file from storage.
   *
   * @param companyUid - Company scope from JWT
   * @param uid - PageLayout uid
   * @param userUid - Acting user uid (for `updatedUserUid`)
   * @returns The layout uid, version, status, and document data
   * @throws HttpError 404 if not found or outside company scope
   * @example
   * const result = await service.open("c1", "pl-1", "u1");
   * // result → { uid: "pl-1", version: 1, status: "EDIT", documentData: {…} }
   */
  open = async (companyUid: string, uid: string, userUid: string): Promise<PageLayoutOpenResponse> => {
    const entity = await prisma.pageLayout.findUnique({
      where: { uid },
      select: {
        uid: true,
        version: true,
        status: true,
        isLock: true,
        planUid: true,
        editionUid: true,
        plan: {
          select: {
            media: { select: { companyUid: true } },
            publish: { select: { pubDate: true } },
          },
        },
      },
    });

    if (!entity || entity.plan.media.companyUid !== companyUid) {
      throw new HttpError(404, "PageLayout not found", "NOT_FOUND");
    }

    const isPress = entity.status === "PRESS";

    if (entity.isLock && !isPress) {
      throw new HttpError(409, "PageLayout is locked by another user", "PAGE_LAYOUT_LOCKED");
    }

    const pubDate = parsePubDateToDate(entity.plan.publish.pubDate);

    if (entity.status === "INIT") {
      const builder = new InitialLayoutBuilder(companyUid);
      const documentData = await builder.build(entity.planUid, entity.editionUid);

      const layoutBuffer = Buffer.from(JSON.stringify(documentData), "utf-8");
      const layoutDir = buildStorageDir("layout", companyUid, pubDate);
      const layoutPath = join(layoutDir, `${uid}.${entity.version}.json`);
      await storage.writeRaw(layoutPath, layoutBuffer);
      logger.log("Initial layout file created", { uid, version: entity.version, path: layoutPath });

      const updated = await prisma.pageLayout.update({
        where: { uid },
        data: { status: "EDIT", isLock: true, lockUserUid: userUid, updatedUserUid: userUid },
      });

      return {
        uid: updated.uid,
        version: updated.version,
        status: updated.status,
        documentData,
      };
    }

    // EDIT or PRESS — load the existing layout file from storage.
    const layoutDir = buildStorageDir("layout", companyUid, pubDate);
    const layoutPath = join(layoutDir, `${entity.uid}.${entity.version}.json`);

    let documentData: Record<string, unknown>;
    try {
      const buffer = await storage.read(layoutPath);
      documentData = JSON.parse(buffer.toString("utf-8")) as Record<string, unknown>;
    } catch {
      logger.error("Layout file not found on storage", { uid, version: entity.version, path: layoutPath });
      throw new HttpError(500, "지면 파일을 읽을 수 없습니다.", "LAYOUT_FILE_MISSING");
    }

    if (!isPress) {
      await prisma.pageLayout.updateMany({
        where: { uid },
        data: { isLock: true, lockUserUid: userUid },
      });
    }

    return {
      uid: entity.uid,
      version: entity.version,
      status: entity.status as PageStatusValue,
      documentData,
    };
  };

  /**
   * Close a page layout, releasing its lock.
   *
   * Sets `isLock = false` on the PageLayout row. Called when the editor
   * navigates away from a layout or the browser unloads.
   *
   * @param companyUid - Company scope from JWT
   * @param uid - PageLayout uid
   * @param userUid - Acting user uid
   * @throws HttpError 404 if not found or outside company scope
   */
  close = async (companyUid: string, uid: string, userUid: string): Promise<void> => {
    const entity = await prisma.pageLayout.findUnique({
      where: { uid },
      select: { isLock: true, plan: { select: { media: { select: { companyUid: true } } } } },
    });

    if (!entity || entity.plan.media.companyUid !== companyUid) {
      throw new HttpError(404, "PageLayout not found", "NOT_FOUND");
    }

    if (!entity.isLock) return;

    await prisma.pageLayout.updateMany({
      where: { uid },
      data: { isLock: false, lockUserUid: null },
    });
    logger.log("PageLayout closed and unlocked", { uid, userUid });
  };

  /**
   * Save the current document data to storage, incrementing the version.
   *
   * Writes the document data to a new file at
   * `layout/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{newVersion}.json` and
   * increments `version` in the DB. The status remains unchanged.
   *
   * @param companyUid - Company scope from JWT
   * @param uid - PageLayout uid
   * @param userUid - Acting user uid (for `updatedUserUid`)
   * @param documentData - The document data to save
   * @returns The updated layout uid, version, status, and saved document data
   * @throws HttpError 404 if not found or outside company scope
   */
  save = async (
    companyUid: string,
    uid: string,
    userUid: string,
    documentData: Record<string, unknown>,
  ): Promise<PageLayoutOpenResponse> => {
    return this._saveToStorage(companyUid, uid, userUid, documentData, undefined);
  };

  /**
   * Save the current document data and set status to PRESS.
   *
   * Same as `save` but also updates `status` to `PRESS`.
   *
   * @param companyUid - Company scope from JWT
   * @param uid - PageLayout uid
   * @param userUid - Acting user uid (for `updatedUserUid`)
   * @param documentData - The document data to save
   * @returns The updated layout uid, version, status, and saved document data
   * @throws HttpError 404 if not found or outside company scope
   */
  press = async (
    companyUid: string,
    uid: string,
    userUid: string,
    documentData: Record<string, unknown>,
  ): Promise<PageLayoutOpenResponse> => {
    return this._saveToStorage(companyUid, uid, userUid, documentData, "PRESS");
  };

  /**
   * Set status to EDIT without saving document data.
   *
   * Used to revert a pressed layout back to editing mode.
   *
   * @param companyUid - Company scope from JWT
   * @param uid - PageLayout uid
   * @param userUid - Acting user uid (for `updatedUserUid`)
   * @returns The updated layout uid, version, status, and current document data
   * @throws HttpError 404 if not found or outside company scope
   */
  unpress = async (
    companyUid: string,
    uid: string,
    userUid: string,
  ): Promise<PageLayoutOpenResponse> => {
    const entity = await prisma.pageLayout.findUnique({
      where: { uid },
      select: {
        uid: true,
        version: true,
        status: true,
        plan: {
          select: {
            media: { select: { companyUid: true } },
            publish: { select: { pubDate: true } },
          },
        },
      },
    });

    if (!entity || entity.plan.media.companyUid !== companyUid) {
      throw new HttpError(404, "PageLayout not found", "NOT_FOUND");
    }

    const updated = await prisma.pageLayout.update({
      where: { uid },
      data: { status: "EDIT", updatedUserUid: userUid },
    });

    const pubDate = parsePubDateToDate(entity.plan.publish.pubDate);
    const layoutDir = buildStorageDir("layout", companyUid, pubDate);
    const layoutPath = join(layoutDir, `${entity.uid}.${updated.version}.json`);

    let documentData: Record<string, unknown>;
    try {
      const buffer = await storage.read(layoutPath);
      documentData = JSON.parse(buffer.toString("utf-8")) as Record<string, unknown>;
    } catch {
      logger.error("Layout file not found on storage", { uid, version: updated.version, path: layoutPath });
      throw new HttpError(500, "지면 파일을 읽을 수 없습니다.", "LAYOUT_FILE_MISSING");
    }

    return {
      uid: updated.uid,
      version: updated.version,
      status: updated.status,
      documentData,
    };
  };

  /**
   * Internal helper: save document data to storage and update DB.
   *
   * @param companyUid - Company scope from JWT
   * @param uid - PageLayout uid
   * @param userUid - Acting user uid
   * @param documentData - Document data to save
   * @param newStatus - Optional status override ("PRESS"); if omitted, status is unchanged
   * @returns The updated layout info with saved document data
   * @throws HttpError 404 if not found or outside company scope
   * @throws HttpError 400 if layout is locked
   */
  private _saveToStorage = async (
    companyUid: string,
    uid: string,
    userUid: string,
    documentData: Record<string, unknown>,
    newStatus: "PRESS" | undefined,
  ): Promise<PageLayoutOpenResponse> => {
    const entity = await prisma.pageLayout.findUnique({
      where: { uid },
      select: {
        uid: true,
        version: true,
        status: true,
        isLock: true,
        plan: {
          select: {
            media: { select: { companyUid: true } },
            publish: { select: { pubDate: true } },
          },
        },
      },
    });

    if (!entity || entity.plan.media.companyUid !== companyUid) {
      throw new HttpError(404, "PageLayout not found", "NOT_FOUND");
    }

    if (entity.isLock) {
      throw new HttpError(409, "PageLayout is locked by another user", "PAGE_LAYOUT_LOCKED");
    }

    const pubDate = parsePubDateToDate(entity.plan.publish.pubDate);
    const layoutBuffer = Buffer.from(JSON.stringify(documentData), "utf-8");

    const updated = await prisma.pageLayout.update({
      where: { uid },
      data: {
        version: { increment: 1 },
        ...(newStatus ? { status: newStatus } : {}),
        updatedUserUid: userUid,
      },
    });

    const layoutDir = buildStorageDir("layout", companyUid, pubDate);
    const layoutPath = join(layoutDir, `${uid}.${updated.version}.json`);
    await storage.writeRaw(layoutPath, layoutBuffer);
    logger.log("Layout file saved", { uid, version: updated.version, status: updated.status, path: layoutPath });

    return {
      uid: updated.uid,
      version: updated.version,
      status: updated.status,
      documentData,
    };
  };
}