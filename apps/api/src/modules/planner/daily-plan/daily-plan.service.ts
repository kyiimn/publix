import { join } from "node:path";
import { prisma } from "@publix/db";
import { createLogger, ErrorCode } from "@publix/core";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import { buildStorageDir } from "@publix/storage";
import { storage } from "@/lib/storage";
import type { DocumentData, DocumentSkeleton, FrameData } from "layout-element/engine";
import {
  extractHeaderFrames,
  removeHeaderFrames,
  removeAdFrames,
  applyTextReplacements,
  buildAdFrame,
  setDocumentChildren,
  normalizeDocumentData,
} from "layout-element/engine";
import { loadHeaderPage } from "@/modules/editor/page-layout/layout-doc-loader";
import { InitialLayoutBuilder } from "@/modules/editor/page-layout/initial-layout-builder";
import { createInitialPageLayout, createInitialPageLayoutsForPublish } from "@/modules/editor/page-layout/page-layout-creator";
import { assertAdInfoOwnership, assertPageHeaderOwnership, assertPageTemplateOwnership, assertPageStructOwnership, getCompanyLimits } from "@/lib/scope-assertions";
import type {
  CreatePagePlanRequest,
  UpdatePagePlanRequest,
  PagePlanListQuery,
  PagePlanResponse,
  PublishResponse,
  NextPubDateQuery,
  NextPubDateResponse,
  GenerateDailyRequest,
  GenerateDailyResponse,
} from "@publix/dto";

const logger = createLogger("PagePlanService");

const DAILY_PLAN_INCLUDE = {
  publish: { select: { uid: true, pubDate: true, pressNum: true, media: { select: { uid: true, companyUid: true, name: true, company: { select: { name: true } } } } } },
  section: { select: { name: true } },
  region: { select: { name: true } },
  pageStruct: { select: { name: true } },
  workerUser: { select: { name: true } },
  adInfo: { select: { name: true } },
  pageHeader: { select: { name: true } },
  pageTemplate: { select: { title: true } },
} as const;

type PagePlanWithRelations = {
  uid: string;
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
  publish: { uid: string; pubDate: string; pressNum: number; media: { uid: string; companyUid: string; name: string; company: { name: string } } };
  section: { name: string };
  region: { name: string };
  pageStruct: { name: string };
  workerUser: { name: string } | null;
  adInfo: { name: string } | null;
  pageHeader: { name: string } | null;
  pageTemplate: { title: string } | null;
};

const formatPagePlan = (dp: PagePlanWithRelations): PagePlanResponse => {
  const { publish, section, region, pageStruct, workerUser, adInfo, pageHeader, pageTemplate, ...rest } = dp;
  return {
    ...rest,
    mediaUid: publish.media.uid,
    companyUid: publish.media.companyUid,
    companyName: publish.media.company.name,
    mediaName: publish.media.name,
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

export class PagePlanService {
  getAll = async (companyUid: string, query: PagePlanListQuery) => {
    const { mediaUid, pubDate } = query;

    const publish = await prisma.publish.findFirst({
      where: { mediaUid, pubDate, media: { companyUid } },
      select: { uid: true },
    });
    if (!publish) {
      throw new HttpError(404, "해당 게재일의 출판 정보가 없습니다. 일일 계획을 먼저 생성해주세요.", "PUBLISH_NOT_FOUND");
    }

    const where = {
      publishUid: publish.uid,
      publish: { media: { companyUid } },
    };

    const items = await prisma.pagePlan.findMany({
      where,
      orderBy: [{ page: "asc" }, { region: { name: "asc" } }],
      include: DAILY_PLAN_INCLUDE,
    });

    const total = await prisma.pagePlan.count({ where });

    return {
      items: items.map(formatPagePlan),
      total,
    };
  };

  getByUid = async (companyUid: string, uid: string) => {
    const entity = await prisma.pagePlan.findUnique({ where: { uid }, include: DAILY_PLAN_INCLUDE });
    if (!entity || entity.publish.media.companyUid !== companyUid) {
      throw new HttpError(404, "PagePlan not found", "NOT_FOUND");
    }
    return formatPagePlan(entity);
  };

  create = async (companyUid: string, dto: CreatePagePlanRequest, userUid: string) => {
    const publish = await prisma.publish.findFirst({
      where: { mediaUid: dto.mediaUid, pubDate: dto.pubDate, media: { companyUid } },
      select: { uid: true },
    });
    if (!publish) {
      throw new HttpError(404, "해당 게재일의 출판 정보가 없습니다. 일일 계획을 먼저 생성해주세요.", "PUBLISH_NOT_FOUND");
    }

    const { pageLimit } = await getCompanyLimits(companyUid);
    if (pageLimit > 0) {
      const count = await prisma.pagePlan.count({ where: { publishUid: publish.uid } });
      if (count >= pageLimit) {
        throw new HttpError(422, "해당 게재일의 면 수 한도를 초과했습니다.", ErrorCode.PAGE_LIMIT_EXCEEDED);
      }
    }

    const data = {
      publishUid: publish.uid,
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
      const entity = await prisma.pagePlan.create({ data, include: DAILY_PLAN_INCLUDE });
      logger.log("PagePlan created", { uid: entity.uid });

      await createInitialPageLayout(companyUid, entity.uid, dto.mediaUid, dto.pubDate, userUid);

      return formatPagePlan(entity);
    } catch (error) {
      return throwPrismaAsHttpError(error, { pageName: "pageName" });
    }
  };

  update = async (companyUid: string, uid: string, dto: UpdatePagePlanRequest) => {
    const existing = await this.getByUid(companyUid, uid);

    // 강판(PRESS)되었거나 잠금(isLock) 상태인 지면/광고지면이 하나라도 있으면
    // 일일계획 수정을 차단한다. 면머리/템플릿/광고규격은 레이아웃 파일 생성의 핵심 입력이므로
    // 강판 이후의 변경은 지면 데이터파일과 PagePlan을 불일치시키고,
    // 잠금 상태에서의 변경은 편집 중인 사용자의 작업 내용과 충돌한다.
    // 레이아웃 파일과 무관한 pageName/colorType/workerUserUid 등의 필드 역시
    // 동일한 PagePlan 행에 묶여 있으므로 일관성을 위해 update 자체를 거부한다.
    const [pressedLayout, pressedAdLayout, lockedLayout, lockedAdLayout] = await Promise.all([
      prisma.pageLayout.findFirst({ where: { planUid: uid, status: "PRESS" }, select: { uid: true } }),
      prisma.pageLayoutAd.findFirst({ where: { planUid: uid, status: "PRESS" }, select: { uid: true } }),
      prisma.pageLayout.findFirst({ where: { planUid: uid, isLock: true }, select: { uid: true } }),
      prisma.pageLayoutAd.findFirst({ where: { planUid: uid, isLock: true }, select: { uid: true } }),
    ]);
    if (pressedLayout || pressedAdLayout) {
      throw new HttpError(
        409,
        "이미 강판된 지면이 있어 일일계획을 수정할 수 없습니다.",
        "DAILY_PLAN_HAS_PRESSED_LAYOUT",
      );
    }
    if (lockedLayout || lockedAdLayout) {
      throw new HttpError(
        409,
        "편집 중인 지면이 있어 일일계획을 수정할 수 없습니다.",
        "DAILY_PLAN_HAS_LOCKED_LAYOUT",
      );
    }

    const data: Record<string, unknown> = {};
    // 게재일(publishUid), 면(page), 섹션(sectionUid), 섹션면(sectionPage),
    // 지역(regionUid), 지면구조(pageStructUid)는 생성 후 변경 불가 — DTO에서 제외됨.
    if (dto.pageName !== undefined) data.pageName = dto.pageName;
    if (dto.colorType !== undefined) data.colorType = dto.colorType;
    if (dto.adInfoUid !== undefined) data.adInfoUid = dto.adInfoUid;
    if (dto.workerUserUid !== undefined) data.workerUserUid = dto.workerUserUid;
    if (dto.pageHeaderUid !== undefined) data.pageHeaderUid = dto.pageHeaderUid;
    if (dto.pageTemplateUid !== undefined) data.pageTemplateUid = dto.pageTemplateUid;

    // Enforce the "exactly one of header/template" rule against the resulting state.
    const nextHeader = data.pageHeaderUid !== undefined ? (data.pageHeaderUid as string | null) : existing.pageHeaderUid;
    const nextTemplate =
      data.pageTemplateUid !== undefined ? (data.pageTemplateUid as string | null) : existing.pageTemplateUid;

    // 변경 여부 감지: pageHeaderUid/pageTemplateUid 중 실제로 바뀌었는지, adInfoUid가 바뀌었는지.
    const headerChanged =
      (data.pageHeaderUid !== undefined && (data.pageHeaderUid as string | null) !== existing.pageHeaderUid) ||
      (data.pageTemplateUid !== undefined && (data.pageTemplateUid as string | null) !== existing.pageTemplateUid);
    const adInfoChanged =
      data.adInfoUid !== undefined && (data.adInfoUid as string | null) !== existing.adInfoUid;

    try {
      const entity = await prisma.pagePlan.update({ where: { uid }, data, include: DAILY_PLAN_INCLUDE });

      if (headerChanged || adInfoChanged) {
        await this._syncLayoutFiles(companyUid, uid, entity, {
          headerChanged,
          adInfoChanged,
          nextHeader,
          nextTemplate,
          nextAdInfoUid: data.adInfoUid !== undefined ? (data.adInfoUid as string | null) : existing.adInfoUid,
        });
      }

      logger.log("PagePlan updated", { uid, headerChanged, adInfoChanged });
      return formatPagePlan(entity);
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
  };

  /**
   * 이미 생성된 PageLayout 지면데이터 파일들을 PagePlan 변경에 맞춰 갱신한다.
   *
   * headerChanged: 모든 PageLayout 파일에서 role="header" 프레임를 제거하고,
   * nextHeader(또는 nextTemplate이 가리키는 PageHeader)에서 추출한 새 헤더 프레임에
   * 치환 규칙을 적용해 다시 삽입한다. 템플릿 변경 시에도 헤더만 적용한다.
   *
   * adInfoChanged: 모든 PageLayout 파일에서 role="ad" 프레임를 제거한다.
   * nextAdInfoUid가 null이 아니면 새 광고 프레임를 삽입하고, null이면 제거만 한다.
   * 그리고 이 PagePlan에 연결된 모든 PageLayoutAd 행과 ad-layout 파일을 삭제한다.
   *
   * 갱신된 PageLayout은 version을 1 증가시켜 새 버전 파일로 저장한다.
   *
   * @param companyUid - 회사 범위
   * @param planUid - PagePlan uid
   * @param plan - 갱신된 PagePlan 엔티티
   * @param changes - 동기화 옵션 (headerChanged, adInfoChanged, nextHeader, nextTemplate, nextAdInfoUid)
   * @returns 없음
   * @throws HttpError 500 if 면머리/템플릿 파일 읽기에 실패한 경우
   */
  private _syncLayoutFiles = async (
    companyUid: string,
    planUid: string,
    plan: PagePlanWithRelations,
    changes: {
      headerChanged: boolean;
      adInfoChanged: boolean;
      nextHeader: string | null;
      nextTemplate: string | null;
      nextAdInfoUid: string | null;
    },
  ): Promise<void> => {
    const layouts = await prisma.pageLayout.findMany({
      where: { planUid },
      select: { uid: true, version: true, editionUid: true },
    });
    if (layouts.length === 0) return;

    let newHeaderFrames: FrameData[] | null = null;
    if (changes.headerChanged) {
      const sourceHeaderUid = await this._resolveHeaderSourceUid(companyUid, changes.nextHeader, changes.nextTemplate);
      if (sourceHeaderUid) {
        await assertPageHeaderOwnership(companyUid, sourceHeaderUid);
        const headerPage = await loadHeaderPage(companyUid, sourceHeaderUid);
        newHeaderFrames = extractHeaderFrames(headerPage.pages?.[0]?.children ?? []);
      } else {
        newHeaderFrames = [];
      }
    }

    // undefined=adInfoChanged 아님, null=제거만, 객체=새 프레임 삽입
    let newAdFrame: FrameData | null | undefined = undefined;
    if (changes.adInfoChanged) {
      if (changes.nextAdInfoUid) {
        await assertAdInfoOwnership(companyUid, changes.nextAdInfoUid);
        const adInfo = await prisma.adInfo.findUnique({
          where: { uid: changes.nextAdInfoUid },
          select: { width: true, height: true },
        });
        if (adInfo) {
          const structData = await this._loadPageStructData(companyUid, plan.pageStructUid);
          newAdFrame = buildAdFrame(Number(adInfo.width), Number(adInfo.height), plan.sectionPage, structData);
        } else {
          newAdFrame = null;
        }
      } else {
        newAdFrame = null;
      }
    }

    const replacements = changes.headerChanged ? await this._buildReplacements(plan) : {};

    const pubDateString = plan.publish.pubDate;
    const layoutDir = buildStorageDir("layout", companyUid, { pubDate: pubDateString });

    for (const layout of layouts) {
      const oldPath = join(layoutDir, `${layout.uid}.${layout.version}.json`);
      let buffer: Buffer;
      try {
        buffer = await storage.read(oldPath);
      } catch {
        logger.error("PageLayout file not found during sync", { uid: layout.uid, version: layout.version, path: oldPath });
        continue;
      }
      const doc = normalizeDocumentData(JSON.parse(buffer.toString("utf-8")) as DocumentData);
      const children = doc.pages[0]?.children ?? [];

      let nextChildren = children;
      if (changes.headerChanged && newHeaderFrames) {
        const withoutHeader = removeHeaderFrames(nextChildren);
        const replacedHeaders = applyTextReplacements([...newHeaderFrames], replacements);
        nextChildren = [...withoutHeader, ...replacedHeaders];
      }
      if (changes.adInfoChanged) {
        const withoutAd = removeAdFrames(nextChildren);
        nextChildren = newAdFrame ? [...withoutAd, newAdFrame] : withoutAd;
      }

      const updatedDoc = setDocumentChildren(doc, nextChildren);
      const newBuffer = Buffer.from(JSON.stringify(updatedDoc), "utf-8");
      const nextVersion = layout.version + 1;
      const newPath = join(layoutDir, `${layout.uid}.${nextVersion}.json`);
      await storage.writeRaw(newPath, newBuffer);

      await prisma.pageLayout.update({
        where: { uid: layout.uid },
        data: { version: nextVersion },
      });
      logger.log("PageLayout synced after PagePlan update", {
        planUid,
        layoutUid: layout.uid,
        prevVersion: layout.version,
        nextVersion,
        headerChanged: changes.headerChanged,
        adInfoChanged: changes.adInfoChanged,
      });
    }

    // adInfoUid 변경 시 기존 PageLayoutAd의 (editionUid, adRegionUid) 세트를 보존하면서
    // 행과 ad-layout 파일을 삭제한 뒤, 동일 세트로 재생성한다.
    // 재생성 시 InitialLayoutBuilder (ad mode)가 업데이트된 PagePlan을 읽으므로
    // 새 adInfoUid가 반영된 초기 ad-layout 파일이 만들어진다.
    if (changes.adInfoChanged) {
      await this._recreateAdLayouts(companyUid, planUid, pubDateString);
    }
  };

  /**
   * 기존 PageLayoutAd의 (editionUid, adRegionUid) 세트를 보존하면서
   * 행과 ad-layout storage 파일을 모두 삭제한 뒤, 동일 세트로 재생성한다.
   *
   * 삭제 단계: 기존 PageLayoutAd 전체를 findMany해 uid·editionUid·adRegionUid를 수집하고,
   * 행을 삭제한 뒤 storage의 ad-layout 파일도 삭제한다.
   *
   * 재생성 단계: editionUid별로 InitialLayoutBuilder (ad mode)를 한 번 호출해 초기 ad-layout
   * 데이터를 얻고, 같은 판의 모든 adRegionUid에 동일한 데이터로 파일을 생성한다.
   * 이는 기존 createBatch/syncBatch의 동작과 일관된다.
   *
   * @param companyUid - 회사 범위
   * @param planUid - PagePlan uid
   * @param pubDate - 게재일 Date (storage 경로 분할용)
   * @returns 없음
   * @throws HttpError 500 if InitialLayoutBuilder (ad mode)가 헤더 소스 누락 등으로 실패한 경우
   */
  private _recreateAdLayouts = async (
    companyUid: string,
    planUid: string,
    pubDate: string,
  ): Promise<void> => {
    const existing = await prisma.pageLayoutAd.findMany({
      where: { planUid },
      select: { uid: true, editionUid: true, adRegionUid: true },
    });
    if (existing.length === 0) return;

    const adLayoutDir = buildStorageDir("ad-layout", companyUid, { pubDate });

    for (const row of existing) {
      await prisma.pageLayoutAd.delete({ where: { uid: row.uid } });
      const adPath = join(adLayoutDir, `${row.uid}.json`);
      await storage.delete(adPath);
      logger.log("PageLayoutAd deleted for recreation", { planUid, layoutAdUid: row.uid, path: adPath });
    }

    // editionUid별로 그룹화하여 동일 판의 adRegionUid 세트를 모은다.
    const editionToRegions = new Map<string, string[]>();
    for (const row of existing) {
      const list = editionToRegions.get(row.editionUid) ?? [];
      list.push(row.adRegionUid);
      editionToRegions.set(row.editionUid, list);
    }

    const builder = new InitialLayoutBuilder(companyUid);
    for (const [editionUid, adRegionUids] of editionToRegions) {
      const pageData = await builder.build(planUid, editionUid, "ad");
      const layoutBuffer = Buffer.from(JSON.stringify(pageData), "utf-8");

      for (const adRegionUid of adRegionUids) {
        const entity = await prisma.pageLayoutAd.create({
          data: {
            planUid,
            editionUid,
            adRegionUid,
            status: "EDIT",
            isLock: false,
          },
        });
        const layoutPath = join(adLayoutDir, `${entity.uid}.json`);
        await storage.writeRaw(layoutPath, layoutBuffer);
        logger.log("PageLayoutAd recreated after adInfo change", {
          planUid,
          layoutAdUid: entity.uid,
          editionUid,
          adRegionUid,
          path: layoutPath,
        });
      }
    }
  };

  /**
   * 변경 후 pageHeaderUid 또는 pageTemplateUid로부터 헤더 소스의 PageHeader uid를 해석한다.
   *
   * nextHeader가 있으면 그대로 반환하고, nextTemplate이 있으면 해당 PageTemplate이
   * 가리키는 pageHeaderUid를 조회해 반환한다. 둘 다 없거나 템플릿이 헤더를 갖지 않으면 null.
   *
   * @param nextHeader - 변경된 pageHeaderUid (string | null)
   * @param nextTemplate - 변경된 pageTemplateUid (string | null)
   * @returns 헤더 소스 PageHeader uid 또는 null
   */
  private _resolveHeaderSourceUid = async (
    companyUid: string,
    nextHeader: string | null,
    nextTemplate: string | null,
  ): Promise<string | null> => {
    if (nextHeader) return nextHeader;
    if (nextTemplate) {
      await assertPageTemplateOwnership(companyUid, nextTemplate);
      const template = await prisma.pageTemplate.findUnique({
        where: { uid: nextTemplate },
        select: { pageHeaderUid: true },
      });
      return template?.pageHeaderUid ?? null;
    }
    return null;
  };

  /**
   * PageStructInfo의 data 컬럼을 로드한다.
   * 광고 프레임 생성 시 좌표 계산에 필요한 width/height/padding을 얻기 위해 사용한다.
   *
   * @param pageStructUid - PageStructInfo uid
   * @returns 지면 구조 데이터 (width, height, padding*, columns, gap 등)
   * @throws HttpError 404 if PageStructInfo가 없는 경우
   */
  private _loadPageStructData = async (companyUid: string, pageStructUid: string): Promise<{
    width: number;
    height: number;
    paddingTop?: number;
    paddingBottom?: number;
    paddingLeft?: number;
    paddingRight?: number;
    columns: number[];
    gap: number;
  }> => {
    await assertPageStructOwnership(companyUid, pageStructUid);
    const pageStruct = await prisma.pageStructInfo.findUnique({
      where: { uid: pageStructUid },
      select: { data: true },
    });
    if (!pageStruct) {
      throw new HttpError(404, "PageStructInfo not found", "NOT_FOUND");
    }
    return pageStruct.data as {
      width: number;
      height: number;
      paddingTop?: number;
      paddingBottom?: number;
      paddingLeft?: number;
      paddingRight?: number;
      columns: number[];
      gap: number;
    };
  };

  /**
   * 헤더 텍스트 치환에 사용할 플레이스홀더 맵을 구성한다.
   *
   * PagePlan의 page/sectionPage/section.name, Publish의 pubDate/pressNum,
   * EditionInfo의 name이 필요하다. 헤더는 모든 PageLayout(판)에 공통 적용되지만
   * $EDT$ 치환값은 판마다 다르므로, 헤더 교체 시점에는 첫 번째 판의 이름을 사용한다.
   *
   * @param plan - PagePlan 엔티티
   * @returns 플레이스홀더 → 값 매핑
   */
  private _buildReplacements = async (plan: PagePlanWithRelations): Promise<Record<string, string>> => {
    const firstEdition = await prisma.pageLayout.findFirst({
      where: { planUid: plan.uid },
      select: { edition: { select: { name: true } } },
    });
    const pubDate = plan.publish.pubDate;
    return {
      $PG$: String(plan.page),
      $SEC$: plan.section.name,
      $SECPG$: String(plan.sectionPage),
      $EDT$: firstEdition?.edition.name ?? "",
      $PNUM$: String(plan.publish.pressNum),
      $PYY$: pubDate.slice(0, 4),
      $PMM$: String(parseInt(pubDate.slice(4, 6), 10)),
      $PDD$: String(parseInt(pubDate.slice(6, 8), 10)),
    };
  };

  /**
   * 일일계획을 삭제한다.
   *
   * 강판(PRESS)되었거나 편집 중(isLock)인 지면(PageLayout)이나 광고지면(PageLayoutAd)이
   * 하나라도 있으면 삭제를 차단한다. 그 외의 모든 관련 데이터(지면·광고지면 행과
   * storage 파일)를 함께 삭제한다.
   *
   * @param companyUid - 회사 범위
   * @param uid - PagePlan uid
   * @throws HttpError 404 if PagePlan not found or outside company scope
   * @throws HttpError 409 if any PageLayout or PageLayoutAd is pressed or locked
   */
  delete = async (companyUid: string, uid: string): Promise<void> => {
    const entity = await prisma.pagePlan.findUnique({
      where: { uid },
      select: {
        uid: true,
        publish: { select: { pubDate: true, media: { select: { companyUid: true } } } },
      },
    });

    if (!entity || entity.publish.media.companyUid !== companyUid) {
      throw new HttpError(404, "PagePlan not found", "NOT_FOUND");
    }

    // 강판(PRESS)되었거나 편집 중(isLock)인 지면/광고지면이 있으면 삭제 불가
    const [pressedLayout, pressedAdLayout, lockedLayout, lockedAdLayout] = await Promise.all([
      prisma.pageLayout.findFirst({ where: { planUid: uid, status: "PRESS" }, select: { uid: true } }),
      prisma.pageLayoutAd.findFirst({ where: { planUid: uid, status: "PRESS" }, select: { uid: true } }),
      prisma.pageLayout.findFirst({ where: { planUid: uid, isLock: true }, select: { uid: true } }),
      prisma.pageLayoutAd.findFirst({ where: { planUid: uid, isLock: true }, select: { uid: true } }),
    ]);
    if (pressedLayout || pressedAdLayout) {
      throw new HttpError(
        409,
        "이미 강판된 지면이 있어 일일계획을 삭제할 수 없습니다.",
        "DAILY_PLAN_HAS_PRESSED_LAYOUT",
      );
    }
    if (lockedLayout || lockedAdLayout) {
      throw new HttpError(
        409,
        "편집 중인 지면이 있어 일일계획을 삭제할 수 없습니다.",
        "DAILY_PLAN_HAS_LOCKED_LAYOUT",
      );
    }

    const pubDateString = entity.publish.pubDate;

    // 관련 지면(PageLayout) 조회 및 storage 파일 삭제
    const layouts = await prisma.pageLayout.findMany({
      where: { planUid: uid },
      select: { uid: true, version: true },
    });
    const layoutDir = buildStorageDir("layout", companyUid, { pubDate: pubDateString });
    await Promise.allSettled(
      layouts.map((pl) =>
        storage.delete(join(layoutDir, `${pl.uid}.${pl.version}.json`)),
      ),
    );

    // 관련 광고지면(PageLayoutAd) 조회 및 storage 파일 삭제
    const adLayouts = await prisma.pageLayoutAd.findMany({
      where: { planUid: uid },
      select: { uid: true },
    });
    const adLayoutDir = buildStorageDir("ad-layout", companyUid, { pubDate: pubDateString });
    await Promise.allSettled(
      adLayouts.map((pla) =>
        storage.delete(join(adLayoutDir, `${pla.uid}.json`)),
      ),
    );

    // DB 삭제: 자식 레코드 먼저 삭제 후 부모 삭제
    await prisma.pageLayoutAd.deleteMany({ where: { planUid: uid } });
    await prisma.pageLayout.deleteMany({ where: { planUid: uid } });
    await prisma.pagePlan.delete({ where: { uid } });

    logger.log("PagePlan deleted with related layouts", {
      uid,
      layoutCount: layouts.length,
      adLayoutCount: adLayouts.length,
    });
  };

  /**
   * mediaUid + pubDate로 단일 Publish를 조회한다.
   *
   * @param companyUid - 회사 범위
   * @param query - { mediaUid, pubDate }
   * @returns PublishResponse 또는 null
   * @throws HttpError 404 if Publish가 없거나 회사 범위 밖
   */
  getPublishByDate = async (companyUid: string, query: { mediaUid: string; pubDate: string }): Promise<PublishResponse | null> => {
    const publish = await prisma.publish.findFirst({
      where: { mediaUid: query.mediaUid, pubDate: query.pubDate, media: { companyUid } },
      select: { uid: true, mediaUid: true, pubDate: true, pressNum: true },
    });
    return publish;
  };

  /**
   * 매체의 다음 게재일과 제호 번호를 계산한다.
   *
   * 1. 해당 매체의 최신 Publish를 pubDate 내림차순으로 조회
   * 2. 최신 pubDate 다음 날부터(또는 오늘부터) 순회하며
   *    MediaInfo.publishDays에 포함되고 Holiday가 아닌 첫째 날을 선택
   * 3. pressNum = 최신 pressNum + 1 (또는 MediaInfo.pressNum + 1)
   *
   * @param companyUid - 회사 범위
   * @param query - { mediaUid }
   * @returns { pubDate: "YYYYMMDD", pressNum }
   * @throws HttpError 404 if MediaInfo가 없거나 회사 범위 밖
   * @throws HttpError 422 if 예정된 게재일이 없음
   * @example
   * getNextPubDate(companyUid, { mediaUid: "..." })
   * // { pubDate: "20260727", pressNum: 2 }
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
   * 주간계획에서 일일계획을 생성한다 (단일 트랜잭션 + PageLayout 생성).
   *
   * 트랜잭션 내부에서 Publish 생성 → MediaInfo.pressNum 갱신 → WeekPlan을
   * PagePlan으로 복사한 뒤, 커밋 후 각 PagePlan마다 기본 PageLayout(EDIT) +
   * 지면데이터 파일을 생성한다.
   *
   * @param companyUid - 회사 범위
   * @param dto - { mediaUid, pubDate, pressNum }
   * @returns { publish, copiedCount }
   * @throws HttpError 404 if MediaInfo가 없거나 회사 범위 밖
   * @example
   * generateDaily(companyUid, { mediaUid: "...", pubDate: "20260727", pressNum: 2 }, userUid)
   * // { publish: { uid, mediaUid, pubDate: "20260727", pressNum: 2 }, copiedCount: 5 }
   * @example
   * // Override the weekday — copy Monday's week plans even though pubDate is a Sunday
   * generateDaily(companyUid, { mediaUid: "...", pubDate: "20260727", pressNum: 2, day: 1 }, userUid)
   */
  generateDaily = async (companyUid: string, dto: GenerateDailyRequest, userUid: string): Promise<GenerateDailyResponse> => {
    const { mediaUid, pubDate, pressNum } = dto;

    const media = await prisma.mediaInfo.findUnique({
      where: { uid: mediaUid },
      include: { company: { select: { uid: true } } },
    });
    if (!media || media.company.uid !== companyUid) {
      throw new HttpError(404, "MediaInfo not found", "NOT_FOUND");
    }

    const [y, m, d] = [Number(pubDate.slice(0, 4)), Number(pubDate.slice(4, 6)) - 1, Number(pubDate.slice(6, 8))];
    const weekday = dto.day ?? new Date(y, m, d).getDay();

    const { pageLimit } = await getCompanyLimits(companyUid);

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

        const pagePlanData = weekPlans.map((wp) => ({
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

        if (pagePlanData.length > 0) {
          await tx.pagePlan.createMany({ data: pagePlanData, skipDuplicates: true });
        }

        const createdCount = await tx.pagePlan.count({ where: { publishUid: publish.uid } });
        if (pageLimit > 0 && createdCount > pageLimit) {
          throw new HttpError(422, "해당 게재일의 면 수 한도를 초과했습니다.", ErrorCode.PAGE_LIMIT_EXCEEDED);
        }

        return { publish, copiedCount: createdCount };
      });

      await createInitialPageLayoutsForPublish(companyUid, result.publish.uid, mediaUid, pubDate, userUid);

      logger.log("Daily plan generated", { publishUid: result.publish.uid, copiedCount: result.copiedCount });
      return result;
    } catch (error) {
      return throwPrismaAsHttpError(error);
    }
  };
}