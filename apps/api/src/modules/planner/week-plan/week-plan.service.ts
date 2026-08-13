import { prisma } from "@paper-gen/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { assertMediaOwnership } from "@/lib/scope-assertions";
import type {
  CreateWeekPlanRequest,
  UpdateWeekPlanRequest,
  WeekPlanListQuery,
  WeekPlanResponse,
  CopyWeekPlanRequest,
  WeekPlanCopyResponse,
} from "@paper-gen/dto";

const logger = createLogger("WeekPlanService");

const WEEK_PLAN_INCLUDE = {
  media: { select: { companyUid: true, name: true, company: { select: { name: true } } } },
  section: { select: { name: true } },
  region: { select: { name: true } },
  pageStruct: { select: { name: true } },
  workerUser: { select: { name: true } },
  adInfo: { select: { name: true } },
  pageHeader: { select: { name: true } },
  pageTemplate: { select: { title: true } },
} as const;

type WeekPlanWithRelations = {
  uid: string;
  mediaUid: string;
  day: number;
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
  media: { companyUid: string; name: string; company: { name: string } };
  section: { name: string };
  region: { name: string };
  pageStruct: { name: string };
  workerUser: { name: string } | null;
  adInfo: { name: string } | null;
  pageHeader: { name: string } | null;
  pageTemplate: { title: string } | null;
};

const formatWeekPlan = (wp: WeekPlanWithRelations): WeekPlanResponse => {
  const { media, section, region, pageStruct, workerUser, adInfo, pageHeader, pageTemplate, ...rest } = wp;
  return {
    ...rest,
    companyUid: media.companyUid,
    companyName: media.company.name,
    mediaName: media.name,
    sectionName: section.name,
    regionName: region.name,
    pageStructName: pageStruct.name,
    workerUserName: workerUser?.name ?? null,
    adInfoName: adInfo?.name ?? null,
    pageHeaderName: pageHeader?.name ?? null,
    pageTemplateName: pageTemplate?.title ?? null,
  };
};

export class WeekPlanService {
  getAll = async (companyUid: string, query: WeekPlanListQuery) => {
    const { mediaUid, day } = query;

    const where = {
      media: { companyUid },
      ...(mediaUid !== undefined && { mediaUid }),
      day,
    };

    const items = await prisma.weekPlan.findMany({
      where,
      orderBy: [{ day: "asc" }, { page: "asc" }, { region: { name: "asc" } }],
      include: WEEK_PLAN_INCLUDE,
    });

    const total = await prisma.weekPlan.count({ where });

    return {
      items: items.map(formatWeekPlan),
      total,
    };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const entity = await prisma.weekPlan.findUnique({ where: { uid }, include: WEEK_PLAN_INCLUDE });
    if (!entity || entity.media.companyUid !== companyUid) {
      throw new HttpError(404, "WeekPlan not found", "NOT_FOUND");
    }
    return formatWeekPlan(entity);
  };

  create = async (companyUid: string, dto: CreateWeekPlanRequest) => {
    await assertMediaOwnership(companyUid, dto.mediaUid);
    const data = {
      mediaUid: dto.mediaUid,
      day: dto.day,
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
      const entity = await prisma.weekPlan.create({ data, include: WEEK_PLAN_INCLUDE });
      logger.log("WeekPlan created", { uid: entity.uid });
      return formatWeekPlan(entity);
    } catch (error) {
      return throwPrismaAsHttpError(error, { pageName: "pageName" });
    }
  };

  update = async (companyUid: string, uid: string, dto: UpdateWeekPlanRequest) => {
    const existing = await this.getByUid(companyUid, uid);
    const data: Record<string, unknown> = {};
    if (dto.day !== undefined) data.day = dto.day;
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
      const entity = await prisma.weekPlan.update({ where: { uid }, data, include: WEEK_PLAN_INCLUDE });
      logger.log("WeekPlan updated", { uid });
      return formatWeekPlan(entity);
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
  };

  delete = async (companyUid: string, uid: string): Promise<void> => {
    await this.getByUid(companyUid, uid);
    await prisma.weekPlan.delete({ where: { uid } });
    logger.log("WeekPlan deleted", { uid });
  };

  copyToDay = async (companyUid: string, dto: CopyWeekPlanRequest): Promise<WeekPlanCopyResponse> => {
    const { mediaUid, sourceDay, targetDay } = dto;

    const sourceRows = await prisma.weekPlan.findMany({
      where: {
        mediaUid,
        day: sourceDay,
        media: { companyUid },
      },
    });

    if (sourceRows.length === 0) {
      throw new HttpError(404, "복사할 주간계획이 없습니다.", "NOT_FOUND");
    }

    const result = await prisma.$transaction(async (tx) => {
      const deleted = await tx.weekPlan.deleteMany({
        where: { mediaUid, day: targetDay, media: { companyUid } },
      });

      const created = await tx.weekPlan.createMany({
        data: sourceRows.map((row) => ({
          mediaUid: row.mediaUid,
          day: targetDay,
          sectionUid: row.sectionUid,
          regionUid: row.regionUid,
          pageStructUid: row.pageStructUid,
          pageName: row.pageName,
          page: row.page,
          sectionPage: row.sectionPage,
          colorType: row.colorType,
          adInfoUid: row.adInfoUid,
          workerUserUid: row.workerUserUid,
          pageHeaderUid: row.pageHeaderUid,
          pageTemplateUid: row.pageTemplateUid,
        })),
      });

      return { deleted: deleted.count, created: created.count };
    });

    logger.log("WeekPlan copied", { mediaUid, sourceDay, targetDay, ...result });
    return result;
  };
}