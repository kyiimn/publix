import { join } from "node:path";
import { prisma } from "@publix/cts-db";
import { createLogger } from "@publix/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { buildStorageDir, buildStoragePath } from "@publix/cts-storage";
import { storage } from "@/lib/storage";
import { assertEditionOwnership, assertPageLimitAvailable, withCompanyQuotaLock } from "@/lib/scope-assertions";
import { InitialLayoutBuilder } from "./initial-layout-builder";
import { createInitialPageLayout } from "./page-layout-creator";
import {
  ProofPrintPageType,
  ProofPrintStatus,
  type PageLayoutListQuery,
  type PageLayoutResponse,
  type PageLayoutOpenResponse,
  type PageStatusValue,
  type CreateNewPageLayoutRequest,
} from "@publix/cts-dto";

const logger = createLogger("PageLayoutService");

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
      section: { select: { name: true } },
      region: { select: { name: true } },
      workerUser: { select: { name: true } },
      publish: { select: { pubDate: true, media: { select: { uid: true, name: true, companyUid: true, company: { select: { name: true } } } } } },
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
    section: { name: string };
    region: { name: string };
    workerUser: { name: string } | null;
    publish: { pubDate: string; media: { uid: string; name: string; companyUid: string; company: { name: string } } };
    adInfo: { name: string } | null;
  };
};

const formatPageLayout = (pl: PageLayoutWithRelations): PageLayoutResponse => {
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
    adInfoName: plan.adInfo?.name ?? null,
    workerUserName: plan.workerUser?.name ?? null,
    lockUserUid: rest.lockUserUid,
    lockUserName: lockUser?.name ?? null,
    editionName: edition.name,
    editionSort: edition.sort,
  };
};

export class PageLayoutService {
  /**
   * List page layouts for a given media and date.
   *
   * Cross-joins PagePlan × EditionInfo. For each pair, returns the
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
      where: { mediaUid, pubDate, media: { companyUid } },
      select: { uid: true },
    });
    if (!publish) {
      throw new HttpError(404, "해당 매체·게재일의 출판 정보가 없습니다. 일일 계획을 먼저 생성해주세요.", "PUBLISH_NOT_FOUND");
    }

    const pagePlans = await prisma.pagePlan.findMany({
      where: { publishUid: publish.uid, publish: { media: { companyUid } } },
      orderBy: [{ page: "asc" }, { regionUid: "asc" }],
      include: {
        section: { select: { name: true } },
        region: { select: { name: true } },
        workerUser: { select: { name: true } },
  publish: { select: { pubDate: true, media: { select: { uid: true, name: true, companyUid: true, company: { select: { name: true } } } } } },
        adInfo: { select: { name: true } },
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
    const existingLayouts = await prisma.pageLayout.findMany({
      where: { planUid: { in: planUids } },
      include: DAILY_PLAN_INCLUDE,
    });

    const layoutMap = new Map<string, PageLayoutWithRelations>();
    for (const layout of existingLayouts) {
      layoutMap.set(`${layout.planUid}_${layout.editionUid}`, layout as unknown as PageLayoutWithRelations);
    }

    const items: PageLayoutResponse[] = [];
    for (const dp of pagePlans) {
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
            pressedCount: 0,
            pressedAt: null,
            updatedAt: null,
            edition: { name: ed.name, sort: ed.sort },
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
              publish: { pubDate: dp.publish.pubDate, media: { uid: dp.publish.media.uid, name: dp.publish.media.name, companyUid: dp.publish.media.companyUid, company: { name: dp.publish.media.company.name } } },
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

    // Verify company scope through PagePlan → Media relation.
    const plan = await prisma.pagePlan.findUnique({
      where: { uid: entity.planUid },
      select: { publish: { select: { media: { select: { companyUid: true } } } } },
    });
    if (!plan || plan.publish.media.companyUid !== companyUid) {
      throw new HttpError(404, "PageLayout not found", "NOT_FOUND");
    }

    return formatPageLayout(entity as unknown as PageLayoutWithRelations);
  };

  /**
   * 특정 PagePlan + Edition 조합의 PageLayout을 EDIT 상태로 생성한다.
   *
   * "지면 열기"에서 INIT 상태(아직 PageLayout 행이 없는) 판을 선택했을 때 호출된다.
   * `InitialLayoutBuilder`로 초기 지면 데이터를 빌드해 storage에 파일로 작성하고,
   * `status="EDIT"`인 PageLayout 행을 생성한다. PageLayoutAd는 별도 흐름에서 생성된다.
   *
   * @param companyUid - 회사 범위 (storage 경로 구성용)
   * @param planUid - PagePlan uid
   * @param editionUid - EditionInfo uid
   * @param userUid - 작업 사용자 uid (createdUserUid 주입용)
   * @returns 생성된 PageLayout (denormalised plan/edition 필드 포함)
   * @throws HttpError 404 if PagePlan이 없거나 회사 범위 밖
   * @throws HttpError 409 if 해당 plan+edition의 PageLayout이 이미 존재
   * @throws HttpError 404 if PagePlan/EditionInfo/PageStructInfo 없음 (InitialLayoutBuilder)
   * @throws HttpError 500 if 헤더/템플릿 storage 파일 읽기 실패 (InitialLayoutBuilder)
   * @example
   * const layout = await service.create(companyUid, planUid, editionUid, userUid);
   * // → { uid, version: 1, status: "EDIT", ... }
   */
  create = async (companyUid: string, planUid: string, editionUid: string, userUid: string): Promise<PageLayoutResponse> => {
    const plan = await prisma.pagePlan.findUnique({
      where: { uid: planUid },
      select: {
        publish: { select: { pubDate: true, media: { select: { companyUid: true } } } },
      },
    });
    if (!plan || plan.publish.media.companyUid !== companyUid) {
      throw new HttpError(404, "PagePlan not found", "NOT_FOUND");
    }

    const existing = await prisma.pageLayout.findUnique({
      where: { planUid_editionUid: { planUid, editionUid } },
    });
    if (existing) {
      throw new HttpError(409, "이미 해당 판의 지면이 존재합니다.", "DUPLICATE_PAGE_LAYOUT");
    }

    const builder = new InitialLayoutBuilder(companyUid);
    const pageData = await builder.build(planUid, editionUid);

    try {
      const entity = await prisma.pageLayout.create({
        data: {
          planUid,
          editionUid,
          status: "EDIT",
          isLock: false,
          pressedCount: 0,
          pressedAt: null,
          createdUserUid: userUid,
        },
        include: DAILY_PLAN_INCLUDE,
      });

      const layoutDir = buildStorageDir("layout", companyUid, { pubDate: plan.publish.pubDate });
      const layoutPath = join(layoutDir, `${entity.uid}.${entity.version}.json`);
      const layoutBuffer = Buffer.from(JSON.stringify(pageData), "utf-8");
      await storage.writeRaw(layoutPath, layoutBuffer);
      logger.log("PageLayout created with initial layout file", { uid: entity.uid, planUid, editionUid, path: layoutPath });

      return formatPageLayout(entity as unknown as PageLayoutWithRelations);
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
  };

  /**
   * 새 PagePlan과 기본 PageLayout을 함께 생성한다 (에디터 "새 지면 만들기" 흐름).
   *
   * PagePlan 행을 생성한 뒤 `createInitialPageLayout`으로 기본 PageLayout(EDIT) +
   * 지면데이터 파일을 생성한다. PageLayoutAd는 광고지역 설정이 별도로 필요하므로 제외.
   *
   * @param companyUid - 회사 범위 (storage 경로 구성용)
   * @param userUid - 작업 사용자 uid (PagePlan.workerUserUid 주입용)
   * @param dto - NewPageLayoutDialog 폼 데이터 (editionUid 포함)
   * @returns 생성된 PagePlan uid
   * @throws HttpError 409 if 동일 publish+media+section+region+page의 PagePlan이 이미 존재
   * @throws HttpError 422/500 via InitialLayoutBuilder
   * @example
   * const { uid } = await service.createNewPage(companyUid, userUid, {
   *   mediaUid, publishUid, editionUid, sectionUid, regionUid, pageStructUid,
   *   pageName: "종합", page: 1, sectionPage: 1, colorType: "CMYK", pageHeaderUid,
   * });
   */
  createNewPage = async (companyUid: string, userUid: string, dto: CreateNewPageLayoutRequest): Promise<{ uid: string }> => {
    const publish = await prisma.publish.findFirst({
      where: { mediaUid: dto.mediaUid, pubDate: dto.pubDate, media: { companyUid } },
      select: { uid: true },
    });
    if (!publish) {
      throw new HttpError(404, "해당 게재일의 출판 정보가 없습니다. 일일 계획을 먼저 생성해주세요.", "PUBLISH_NOT_FOUND");
    }

    try {
      const plan = await withCompanyQuotaLock(companyUid, async (tx) => {
        await assertPageLimitAvailable(companyUid, publish.uid, tx);
        return tx.pagePlan.create({
          data: {
            publishUid: publish.uid,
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
          select: { uid: true },
        });
      });

      await createInitialPageLayout(companyUid, plan.uid, dto.mediaUid, dto.pubDate, userUid, dto.editionUid);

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
   * PagePlan, saves the provided pageData as the initial layout file,
   * and returns the new layout's uid and data. The caller is responsible
   * for closing the source layout.
   *
   * @param companyUid - Company scope from JWT
   * @param sourceUid - Source PageLayout uid (the layout being copied from)
   * @param targetEditionUid - Target EditionInfo uid
   * @param userUid - Acting user uid
   * @param pageData - Document data to copy into the new layout
   * @returns The new layout's uid, version, status, and document data
   * @throws HttpError 404 if the source layout is not found or out of scope
   * @throws HttpError 409 if a layout already exists for the target edition
   */
  copyToEdition = async (
    companyUid: string,
    sourceUid: string,
    targetEditionUid: string,
    userUid: string,
    pageData: Record<string, unknown>,
  ): Promise<PageLayoutOpenResponse> => {
    const source = await prisma.pageLayout.findUnique({
      where: { uid: sourceUid },
      select: {
        planUid: true,
        plan: {
          select: {
            publish: { select: { pubDate: true, media: { select: { companyUid: true } } } },
          },
        },
      },
    });

    if (!source || source.plan.publish.media.companyUid !== companyUid) {
      throw new HttpError(404, "PageLayout not found", "NOT_FOUND");
    }

    await assertEditionOwnership(companyUid, targetEditionUid);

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
        pressedCount: 0,
        pressedAt: null,
        createdUserUid: userUid,
      },
    });

    const layoutBuffer = Buffer.from(JSON.stringify(pageData), "utf-8");
    const layoutDir = buildStorageDir("layout", companyUid, { pubDate: source.plan.publish.pubDate });
    const layoutPath = join(layoutDir, `${created.uid}.${created.version}.json`);
    await storage.writeRaw(layoutPath, layoutBuffer);
    logger.log("Layout copied to edition", { sourceUid, newUid: created.uid, editionUid: targetEditionUid, path: layoutPath });

    return {
      uid: created.uid,
      version: created.version,
      status: created.status,
      pressedCount: created.pressedCount,
      pressedAt: created.pressedAt ? created.pressedAt.toISOString() : null,
      pageData,
    };
  };

  /**
   * PageLayout을 편집하기 위해 연다.
   *
   * DB에 PageLayout 행이 존재한다는 것은 지면데이터 파일도 storage에 존재한다는
   * 의미이므로(생성 시 함께 작성됨), 파일을 읽어 반환하고 잠금을 설정한다.
   * `PRESS` 상태는 잠금을 설정하지 않고 읽기 전용으로 반환한다.
   *
   * @param companyUid - 회사 범위
   * @param uid - PageLayout uid
   * @param userUid - 작업 사용자 uid (lockUserUid, updatedUserUid)
   * @returns layout uid, version, status, document data
   * @throws HttpError 404 if PageLayout이 없거나 회사 범위 밖
   * @throws HttpError 409 if 다른 사용자가 잠근 상태
   * @throws HttpError 500 if storage에서 지면 파일을 읽을 수 없음
   * @example
   * const result = await service.open("c1", "pl-1", "u1");
   * // result → { uid: "pl-1", version: 1, status: "EDIT", pageData: {…} }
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
      throw new HttpError(404, "PageLayout not found", "NOT_FOUND");
    }

    const isPress = entity.status === "PRESS";

    if (entity.isLock && !isPress) {
      throw new HttpError(409, "PageLayout is locked by another user", "PAGE_LAYOUT_LOCKED");
    }

    const layoutDir = buildStorageDir("layout", companyUid, { pubDate: entity.plan.publish.pubDate });
    const layoutPath = join(layoutDir, `${entity.uid}.${entity.version}.json`);

    let pageData: Record<string, unknown>;
    try {
      const buffer = await storage.read(layoutPath);
      pageData = JSON.parse(buffer.toString("utf-8")) as Record<string, unknown>;
    } catch {
      logger.error("Layout file not found on storage", { uid, version: entity.version, path: layoutPath });
      throw new HttpError(500, "지면 파일을 읽을 수 없습니다.", "LAYOUT_FILE_MISSING");
    }

    if (!isPress) {
      await prisma.pageLayout.updateMany({
        where: { uid },
        data: { isLock: true, lockUserUid: userUid, updatedAt: entity.updatedAt },
      });
    }

    return {
      uid: entity.uid,
      version: entity.version,
      status: entity.status as PageStatusValue,
      pressedCount: entity.pressedCount,
      pressedAt: entity.pressedAt ? entity.pressedAt.toISOString() : null,
      pageData,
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
      select: { isLock: true, updatedAt: true, plan: { select: { publish: { select: { media: { select: { companyUid: true } } } } } } },
    });

    if (!entity || entity.plan.publish.media.companyUid !== companyUid) {
      throw new HttpError(404, "PageLayout not found", "NOT_FOUND");
    }

    if (!entity.isLock) return;

    await prisma.pageLayout.updateMany({
      where: { uid },
      data: { isLock: false, lockUserUid: null, updatedAt: entity.updatedAt },
    });
    logger.log("PageLayout closed and unlocked", { uid, userUid });
  };

  unlock = async (companyUid: string, uid: string, userUid: string, isAdmin: boolean): Promise<void> => {
    const entity = await prisma.pageLayout.findUnique({
      where: { uid },
      select: { isLock: true, lockUserUid: true, updatedAt: true, plan: { select: { publish: { select: { media: { select: { companyUid: true } } } } } } },
    });

    if (!entity) {
      throw new HttpError(404, "PageLayout not found", "NOT_FOUND");
    }

    if (entity.plan.publish.media.companyUid !== companyUid) {
      throw new HttpError(404, "PageLayout not found", "NOT_FOUND");
    }

    if (!entity.isLock) return;

    if (!isAdmin && entity.lockUserUid !== userUid) {
      throw new HttpError(409, "잠근 사용자만 잠금 해제할 수 있습니다.", "LOCKED_BY_OTHER");
    }

    await prisma.pageLayout.updateMany({
      where: { uid },
      data: { isLock: false, lockUserUid: null, updatedAt: entity.updatedAt },
    });
    logger.log("PageLayout unlocked", { uid, userUid, isAdmin });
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
   * @param pageData - The document data to save
   * @returns The updated layout uid, version, status, and saved document data
   * @throws HttpError 404 if not found or outside company scope
   */
  save = async (
    companyUid: string,
    uid: string,
    userUid: string,
    pageData: Record<string, unknown>,
  ): Promise<PageLayoutOpenResponse> => {
    return this._saveToStorage(companyUid, uid, userUid, pageData, undefined);
  };

  /**
   * Save the current document data and set status to PRESS.
   *
   * Same as `save` but also updates `status` to `PRESS`.
   *
   * @param companyUid - Company scope from JWT
   * @param uid - PageLayout uid
   * @param userUid - Acting user uid (for `updatedUserUid`)
   * @param pageData - The document data to save
   * @returns The updated layout uid, version, status, and saved document data
   * @throws HttpError 404 if not found or outside company scope
   */
  press = async (
    companyUid: string,
    uid: string,
    userUid: string,
    pageData: Record<string, unknown>,
  ): Promise<PageLayoutOpenResponse> => {
    return this._saveToStorage(companyUid, uid, userUid, pageData, "PRESS");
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
            publish: { select: { pubDate: true, media: { select: { companyUid: true } } } },
          },
        },
      },
    });

    if (!entity || entity.plan.publish.media.companyUid !== companyUid) {
      throw new HttpError(404, "PageLayout not found", "NOT_FOUND");
    }

    const updated = await prisma.pageLayout.update({
      where: { uid },
      data: { status: "EDIT", isLock: true, lockUserUid: userUid, updatedUserUid: userUid },
    });

    const layoutDir = buildStorageDir("layout", companyUid, { pubDate: entity.plan.publish.pubDate });
    const layoutPath = join(layoutDir, `${entity.uid}.${updated.version}.json`);

    let pageData: Record<string, unknown>;
    try {
      const buffer = await storage.read(layoutPath);
      pageData = JSON.parse(buffer.toString("utf-8")) as Record<string, unknown>;
    } catch {
      logger.error("Layout file not found on storage", { uid, version: updated.version, path: layoutPath });
      throw new HttpError(500, "지면 파일을 읽을 수 없습니다.", "LAYOUT_FILE_MISSING");
    }

    return {
      uid: updated.uid,
      version: updated.version,
      status: updated.status,
      pressedCount: updated.pressedCount,
      pressedAt: updated.pressedAt ? updated.pressedAt.toISOString() : null,
      pageData,
    };
  };

  /**
   * 교정출력을 요청한다. ProofPrintControl 레코드를 생성하고 지면 데이터 스냅샷을 스토리지에 저장한다.
   * 프린터가 해당 지면의 매체에 속하고 사용중(isUse=true)인지 검증하며,
   * 스냅샷은 ProofPrintControl 생성일시 기준
   * `proof-print/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.json` 경로에 저장된다.
   * (companyUid는 ProofPrintControl의 media 관계를 경유해 확인한다)
   *
   * @param companyUid - Company scope from JWT
   * @param uid - PageLayout uid (교정 대상 지면)
   * @param userUid - Acting user uid (printedUserUid)
   * @param dto - proof 요청 (printerUid, pageData)
   * @returns 생성된 ProofPrintControl uid와 저장된 스냅샷 파일의 상대 경로
   * @throws HttpError 404 if layout or printer not found or outside company scope
   * @throws HttpError 409 if printer is not in use
   */
  proof = async (
    companyUid: string,
    uid: string,
    userUid: string,
    dto: { printerUid: string; pageData: Record<string, unknown> },
  ): Promise<{ controlUid: string; snapshotPath: string }> => {
    const entity = await prisma.pageLayout.findUnique({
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
      throw new HttpError(404, "PageLayout not found", "NOT_FOUND");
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
        pageType: ProofPrintPageType.PAGE_LAYOUT,
        targetUid: entity.uid,
        status: ProofPrintStatus.INIT,
        printedUserUid: userUid,
      },
    });

    const snapshotPath = buildStoragePath("proof-print", companyUid, control.uid, "json", {
      createdAt: control.createdAt,
    });
    await storage.writeRaw(snapshotPath, Buffer.from(JSON.stringify(dto.pageData), "utf-8"));
    logger.log("ProofPrintControl created", { layoutUid: uid, printerUid: dto.printerUid, controlUid: control.uid, snapshotPath });
    return { controlUid: control.uid, snapshotPath };
  };

  /**
   * Internal helper: save document data to storage and update DB.
   *
   * @param companyUid - Company scope from JWT
   * @param uid - PageLayout uid
   * @param userUid - Acting user uid
   * @param pageData - Document data to save
   * @param newStatus - Optional status override ("PRESS"); if omitted, status is unchanged
   * @returns The updated layout info with saved document data
   * @throws HttpError 404 if not found or outside company scope
   * @throws HttpError 400 if layout is locked
   */
  private _saveToStorage = async (
    companyUid: string,
    uid: string,
    userUid: string,
    pageData: Record<string, unknown>,
    newStatus: "PRESS" | undefined,
  ): Promise<PageLayoutOpenResponse> => {
    const entity = await prisma.pageLayout.findUnique({
      where: { uid },
      select: {
        uid: true,
        version: true,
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
      throw new HttpError(404, "PageLayout not found", "NOT_FOUND");
    }

    if (!entity.isLock || entity.lockUserUid !== userUid) {
      throw new HttpError(409, "PageLayout is not locked by you", "PAGE_LAYOUT_NOT_LOCKED");
    }

    const layoutBuffer = Buffer.from(JSON.stringify(pageData), "utf-8");

    const updated = await prisma.pageLayout.update({
      where: { uid },
      data: {
        version: { increment: 1 },
        ...(newStatus ? { status: newStatus } : {}),
        updatedUserUid: userUid,
        ...(newStatus === "PRESS" ? { isLock: false, lockUserUid: null, pressedCount: { increment: 1 }, pressedAt: new Date() } : {}),
      },
    });

    const layoutDir = buildStorageDir("layout", companyUid, { pubDate: entity.plan.publish.pubDate });
    const layoutPath = join(layoutDir, `${uid}.${updated.version}.json`);
    await storage.writeRaw(layoutPath, layoutBuffer);
    logger.log("Layout file saved", { uid, version: updated.version, status: updated.status, path: layoutPath });

    return {
      uid: updated.uid,
      version: updated.version,
      status: updated.status,
      pressedCount: updated.pressedCount,
      pressedAt: updated.pressedAt ? updated.pressedAt.toISOString() : null,
      pageData,
    };
  };
}