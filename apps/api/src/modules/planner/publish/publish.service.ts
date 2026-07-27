import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import type {
  PublishListQuery,
  PublishResponse,
  NextPubDateQuery,
  NextPubDateResponse,
  GenerateDailyRequest,
  GenerateDailyResponse,
} from "@paper-gen/dto";

const logger = createLogger("PublishService");

const PUBLISH_INCLUDE = {
  media: { select: { companyUid: true } },
} as const;

type PublishWithRelations = {
  uid: string;
  mediaUid: string;
  pubDate: string;
  pressNum: number;
  media: { companyUid: string };
};

const formatPublish = (p: PublishWithRelations): PublishResponse => {
  const { media, ...rest } = p;
  return {
    ...rest,
  };
};

export class PublishService {
  getAll = async (companyUid: string, query: PublishListQuery) => {
    const { mediaUid } = query;

    const where = {
      media: { companyUid },
      ...(mediaUid !== undefined && { mediaUid }),
    };

    const items = await prisma.publish.findMany({
      where,
      orderBy: [{ pubDate: "desc" }, { pressNum: "asc" }],
      include: PUBLISH_INCLUDE,
    });

    const total = await prisma.publish.count({ where });

    return {
      items: items.map(formatPublish),
      total,
    };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const entity = await prisma.publish.findUnique({ where: { uid }, include: PUBLISH_INCLUDE });
    if (!entity || entity.media.companyUid !== companyUid) {
      throw new HttpError(404, "Publish not found", "NOT_FOUND");
    }
    return formatPublish(entity);
  };

  /**
   * Compute the next recommended publish date and press number for a media.
   *
   * Algorithm:
   * 1. Find the latest Publish row for the media (by `pubDate` descending).
   *    If none exists, treat the latest publish date as **yesterday** — so the scan starts from today.
   * 2. Start from the day after that latest `pubDate` (or today if the latest was yesterday/missing).
   * 3. Walk forward day-by-day, skipping:
   *    - days whose weekday (0=Sun … 6=Sat) is NOT in `MediaInfo.publishDays`, and
   *    - days that match a Holiday row for the media.
   * 4. The first non-skipped day is the recommended `pubDate`.
   * 5. `pressNum` = latest `pressNum` + 1 (or `MediaInfo.pressNum + 1` if no Publish rows, or 1 if neither exists).
   *
   * @param companyUid - The company scope from JWT
   * @param query - `{ mediaUid }`
   * @returns `{ pubDate: "YYYYMMDD", pressNum }`
   *
   * @example
   * // Latest Publish is 2026-07-25 (Fri), publishDays=[1,2,3,4,5], no holidays → "20260727" (Mon)
   * getNextPubDate(companyUid, { mediaUid: "..." }) // { pubDate: "20260727", pressNum: 2 }
   */
  getNextPubDate = async (companyUid: string, query: NextPubDateQuery): Promise<NextPubDateResponse> => {
    const { mediaUid } = query;

    const media = await prisma.mediaInfo.findUnique({
      where: { uid: mediaUid },
      include: { company: { select: { uid: true } } },
    });
    if (!media || media.company.uid !== companyUid) {
      throw new HttpError(404, "MediaInfo not found", "NOT_FOUND");
    }

    const publishDaysRaw = media.publishDays ?? "0,1,2,3,4,5,6";
    const publishDaySet = new Set<number>(publishDaysRaw.split(",").map((d) => Number(d)).filter((n) => !Number.isNaN(n)));

    const holidays = await prisma.holiday.findMany({
      where: { mediaUid },
      select: { year: true, month: true, day: true },
    });
    const holidaySet = new Set<string>(holidays.map((h) => `${h.year}-${String(h.month).padStart(2, "0")}-${String(h.day).padStart(2, "0")}`));

    const latest = await prisma.publish.findFirst({
      where: { mediaUid },
      orderBy: { pubDate: "desc" },
    });

    const today = new Date();
    const todayStr = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, "0")}${String(today.getDate()).padStart(2, "0")}`;

    // 기존 게재일이 없으면 최종 게재일을 어제로 간주 → 스캔이 오늘부터 시작
    let startStr: string;
    if (latest) {
      startStr = latest.pubDate >= todayStr ? latest.pubDate : todayStr;
    } else {
      const yesterday = new Date(today);
      yesterday.setDate(yesterday.getDate() - 1);
      startStr = `${yesterday.getFullYear()}${String(yesterday.getMonth() + 1).padStart(2, "0")}${String(yesterday.getDate()).padStart(2, "0")}`;
    }

    const [y, m, d] = [Number(startStr.slice(0, 4)), Number(startStr.slice(4, 6)) - 1, Number(startStr.slice(6, 8))];
    const cursor = new Date(y, m, d);

    cursor.setDate(cursor.getDate() + 1);
    let nextPubDate = "";
    for (let i = 0; i < 366 * 2; i++) {
      const weekday = cursor.getDay();
      const dateKey = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}-${String(cursor.getDate()).padStart(2, "0")}`;
      if (publishDaySet.has(weekday) && !holidaySet.has(dateKey)) {
        nextPubDate = `${cursor.getFullYear()}${String(cursor.getMonth() + 1).padStart(2, "0")}${String(cursor.getDate()).padStart(2, "0")}`;
        break;
      }
      cursor.setDate(cursor.getDate() + 1);
    }

    if (!nextPubDate) {
      throw new HttpError(422, "예정된 게재일이 없습니다. 매체의 게재요일 또는 휴일 설정을 확인하세요.", "NO_PUBLISH_DATE");
    }

    const basePressNum = latest ? latest.pressNum : media.pressNum;
    const nextPressNum = basePressNum + 1;

    return { pubDate: nextPubDate, pressNum: nextPressNum };
  };

  /**
   * Generate a daily plan set from WeekPlan in a single transaction.
   *
   * Steps (all inside `prisma.$transaction`):
   * 1. Create a `Publish` row (`mediaUid`, `pubDate`, `pressNum`).
   * 2. Update `MediaInfo.pressNum` to the new `pressNum` (최종 제호).
   * 3. Compute the weekday (0=Sun … 6=Sat) from `pubDate`.
   * 4. Fetch matching `WeekPlan` rows for `(mediaUid, day=weekday)`.
   * 5. Copy each WeekPlan row into a `DailyPlan` row linked to the new `publishUid`,
   *    skipping any that would violate the `@@unique([publishUid, mediaUid, sectionUid, regionUid, page])` constraint.
   *
   * @param companyUid - The company scope from JWT
   * @param dto - `{ mediaUid, pubDate, pressNum }`
   * @returns `{ publish, copiedCount }`
   *
   * @example
   * // pubDate "20260727" is Monday (day=1) → copies WeekPlan rows where day=1
   * generateDaily(companyUid, { mediaUid: "...", pubDate: "20260727", pressNum: 2 })
   * // { publish: { uid, mediaUid, pubDate: "20260727", pressNum: 2 }, copiedCount: 5 }
   */
  generateDaily = async (companyUid: string, dto: GenerateDailyRequest): Promise<GenerateDailyResponse> => {
    const { mediaUid, pubDate, pressNum } = dto;

    const media = await prisma.mediaInfo.findUnique({
      where: { uid: mediaUid },
      include: { company: { select: { uid: true } } },
    });
    if (!media || media.company.uid !== companyUid) {
      throw new HttpError(404, "MediaInfo not found", "NOT_FOUND");
    }

    const [y, m, d] = [Number(pubDate.slice(0, 4)), Number(pubDate.slice(4, 6)) - 1, Number(pubDate.slice(6, 8))];
    const weekday = new Date(y, m, d).getDay();

    try {
      const result = await prisma.$transaction(async (tx) => {
        const publish = await tx.publish.create({
          data: { mediaUid, pubDate, pressNum },
        });

        await tx.mediaInfo.update({
          where: { uid: mediaUid },
          data: { pressNum },
        });

        const weekPlans = await tx.weekPlan.findMany({
          where: { mediaUid, day: weekday },
        });

        const dailyPlanData = weekPlans.map((wp) => ({
          mediaUid: wp.mediaUid,
          publishUid: publish.uid,
          sectionUid: wp.sectionUid,
          regionUid: wp.regionUid,
          pageStructUid: wp.pageStructUid,
          pageName: wp.pageName,
          page: wp.page,
          sectionPage: wp.sectionPage,
          colorType: wp.colorType,
          ...(wp.adInfoUid !== null && { adInfoUid: wp.adInfoUid }),
          ...(wp.workerUserUid !== null && { workerUserUid: wp.workerUserUid }),
          ...(wp.pageHeaderUid !== null && { pageHeaderUid: wp.pageHeaderUid }),
          ...(wp.pageTemplateUid !== null && { pageTemplateUid: wp.pageTemplateUid }),
        }));

        if (dailyPlanData.length > 0) {
          await tx.dailyPlan.createMany({ data: dailyPlanData, skipDuplicates: true });
        }

        return { publish, copiedCount: dailyPlanData.length };
      });

      logger.log("Daily plan generated", { publishUid: result.publish.uid, copiedCount: result.copiedCount });
      return result;
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
  };
}