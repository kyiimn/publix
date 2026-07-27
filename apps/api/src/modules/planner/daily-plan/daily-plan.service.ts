import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import type {
  CreateDailyPlanRequest,
  UpdateDailyPlanRequest,
  DailyPlanListQuery,
  DailyPlanResponse,
} from "@paper-gen/dto";

const logger = createLogger("DailyPlanService");

const DAILY_PLAN_INCLUDE = {
  publish: { select: { pubDate: true, pressNum: true } },
  media: { select: { companyUid: true, name: true, company: { select: { name: true } } } },
  section: { select: { name: true } },
  region: { select: { name: true } },
  pageStruct: { select: { name: true } },
  workerUser: { select: { name: true } },
  adInfo: { select: { name: true } },
  pageHeader: { select: { name: true } },
  pageTemplate: { select: { title: true } },
} as const;

type DailyPlanWithRelations = {
  uid: string;
  mediaUid: string;
  publishUid: string;
  sectionUid: string;
  regionUid: string;
  pageStructUid: string;
  pageName: string;
  page: number;
  sectionPage: number;
  colorType: "CMYK" | "GRAY" | "RGB";
  adInfoUid: string | null;
  workerUserUid: string | null;
  pageHeaderUid: string | null;
  pageTemplateUid: string | null;
  publish: { pubDate: string; pressNum: number };
  media: { companyUid: string; name: string; company: { name: string } };
  section: { name: string };
  region: { name: string };
  pageStruct: { name: string };
  workerUser: { name: string } | null;
  adInfo: { name: string } | null;
  pageHeader: { name: string } | null;
  pageTemplate: { title: string } | null;
};

const formatDailyPlan = (dp: DailyPlanWithRelations): DailyPlanResponse => {
  const { publish, media, section, region, pageStruct, workerUser, adInfo, pageHeader, pageTemplate, ...rest } = dp;
  return {
    ...rest,
    companyUid: media.companyUid,
    companyName: media.company.name,
    mediaName: media.name,
    pubDate: publish.pubDate,
    pressNum: publish.pressNum,
    sectionName: section.name,
    regionName: region.name,
    pageStructName: pageStruct.name,
    workerUserName: workerUser?.name ?? null,
    adInfoName: adInfo?.name ?? null,
    pageHeaderName: pageHeader?.name ?? null,
    pageTemplateName: pageTemplate?.title ?? null,
  };
};

export class DailyPlanService {
  getAll = async (companyUid: string, query: DailyPlanListQuery) => {
    const { mediaUid, publishUid } = query;

    const where = {
      media: { companyUid },
      ...(mediaUid !== undefined && { mediaUid }),
      publishUid,
    };

    const items = await prisma.dailyPlan.findMany({
      where,
      orderBy: [{ page: "asc" }, { region: { name: "asc" } }],
      include: DAILY_PLAN_INCLUDE,
    });

    const total = await prisma.dailyPlan.count({ where });

    return {
      items: items.map(formatDailyPlan),
      total,
    };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const entity = await prisma.dailyPlan.findUnique({ where: { uid }, include: DAILY_PLAN_INCLUDE });
    if (!entity || entity.media.companyUid !== companyUid) {
      throw new HttpError(404, "DailyPlan not found", "NOT_FOUND");
    }
    return formatDailyPlan(entity);
  };

  create = async (_companyUid: string, dto: CreateDailyPlanRequest) => {
    const data = {
      mediaUid: dto.mediaUid,
      publishUid: dto.publishUid,
      sectionUid: dto.sectionUid,
      regionUid: dto.regionUid,
      pageStructUid: dto.pageStructUid,
      pageName: dto.pageName,
      page: dto.page,
      sectionPage: dto.sectionPage,
      colorType: dto.colorType,
      ...(dto.adInfoUid !== undefined && { adInfoUid: dto.adInfoUid }),
      ...(dto.workerUserUid !== undefined && { workerUserUid: dto.workerUserUid }),
      ...(dto.pageHeaderUid !== undefined && { pageHeaderUid: dto.pageHeaderUid }),
      ...(dto.pageTemplateUid !== undefined && { pageTemplateUid: dto.pageTemplateUid }),
    };
    try {
      const entity = await prisma.dailyPlan.create({ data, include: DAILY_PLAN_INCLUDE });
      logger.log("DailyPlan created", { uid: entity.uid });
      return formatDailyPlan(entity);
    } catch (error) {
      return throwPrismaAsHttpError(error, { pageName: "pageName" });
    }
  };

  update = async (companyUid: string, uid: string, dto: UpdateDailyPlanRequest) => {
    const existing = await this.getByUid(companyUid, uid);
    const data: Record<string, unknown> = {};
    if (dto.sectionUid !== undefined) data.sectionUid = dto.sectionUid;
    if (dto.regionUid !== undefined) data.regionUid = dto.regionUid;
    if (dto.pageStructUid !== undefined) data.pageStructUid = dto.pageStructUid;
    if (dto.pageName !== undefined) data.pageName = dto.pageName;
    if (dto.page !== undefined) data.page = dto.page;
    if (dto.sectionPage !== undefined) data.sectionPage = dto.sectionPage;
    if (dto.colorType !== undefined) data.colorType = dto.colorType;
    if (dto.adInfoUid !== undefined) data.adInfoUid = dto.adInfoUid;
    if (dto.workerUserUid !== undefined) data.workerUserUid = dto.workerUserUid;
    if (dto.pageHeaderUid !== undefined) data.pageHeaderUid = dto.pageHeaderUid;
    if (dto.pageTemplateUid !== undefined) data.pageTemplateUid = dto.pageTemplateUid;

    // Enforce the "exactly one of header/template" rule against the resulting state.
    const nextHeader = data.pageHeaderUid !== undefined ? (data.pageHeaderUid as string | null) : existing.pageHeaderUid;
    const nextTemplate =
      data.pageTemplateUid !== undefined ? (data.pageTemplateUid as string | null) : existing.pageTemplateUid;
    if ((nextHeader !== null) === (nextTemplate !== null)) {
      throw new HttpError(422, "pageHeaderUid 또는 pageTemplateUid 중 하나는 반드시 선택되어야 합니다.", "HEADER_OR_TEMPLATE_REQUIRED");
    }

    try {
      const entity = await prisma.dailyPlan.update({ where: { uid }, data, include: DAILY_PLAN_INCLUDE });
      logger.log("DailyPlan updated", { uid });
      return formatDailyPlan(entity);
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.dailyPlan.delete({ where: { uid } });
    logger.log("DailyPlan deleted", { uid });
  };
}