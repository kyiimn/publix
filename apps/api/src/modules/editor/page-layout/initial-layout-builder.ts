import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { storage, buildStoragePath } from "@/modules/storage";
import {
  extractHeaderBoxes,
  removeHeaderBoxes,
  applyTextReplacements,
  buildAdBox,
} from "./layout-sync-helpers";

const logger = createLogger("InitialLayoutBuilder");

/** InitialLayoutBuilder가 동작할 모드. */
export type LayoutBuilderMode = "page" | "ad";

/**
 * DailyPlan + EditionInfo로부터 초기 지면 데이터를 조립하는 빌더.
 *
 * 처리 순서:
 * 1. PageStructInfo.data로 기본 DocumentData 생성
 * 2. 면머리(PageHeader) 또는 템플릿(PageTemplate → PageHeader)에서 header 박스 추출
 * 3. 텍스트 플레이스홀더($PAGE$, $SEC$, ...) 치환
 *    - `'page'` 모드: 헤더 박스에만 치환 적용 (기본)
 *    - `'ad'` 모드: 헤더 + 템플릿 박스 전체에 치환 적용
 * 4. 템플릿의 경우 header를 제거한 나머지 박스 결합
 * 5. AdInfo로 광고 박스 생성 및 배치
 *
 * @param planUid - DailyPlan uid
 * @param editionUid - EditionInfo uid
 * @param mode - `'page'` (헤더만 치환) 또는 `'ad'` (전체 children 치환)
 * @returns 조립된 초기 지면 데이터
 * @throws HttpError 422 if DailyPlan에 pageHeaderUid도 pageTemplateUid도 없음
 * @throws HttpError 500 if storage 파일 읽기 실패
 */
export class InitialLayoutBuilder {
  /**
   * @param companyUid - 회사 범위 (storage 경로 구성용)
   */
  constructor(private readonly _companyUid: string) { }

  build = async (planUid: string, editionUid: string, mode: LayoutBuilderMode = "page"): Promise<Record<string, unknown>> => {
    const [plan, edition] = await Promise.all([
      prisma.dailyPlan.findUnique({
        where: { uid: planUid },
        select: {
          page: true,
          sectionPage: true,
          pageName: true,
          pageHeaderUid: true,
          pageTemplateUid: true,
          adInfoUid: true,
          pageStructUid: true,
          section: { select: { name: true } },
          publish: { select: { pubDate: true, pressNum: true } },
        },
      }),
      prisma.editionInfo.findUnique({
        where: { uid: editionUid },
        select: { name: true },
      }),
    ]);

    if (!plan) {
      throw new HttpError(404, "DailyPlan not found", "NOT_FOUND");
    }
    if (!edition) {
      throw new HttpError(404, "EditionInfo not found", "NOT_FOUND");
    }

    // 1. PageStructInfo.data로 기본 DocumentData 생성
    const pageStruct = await prisma.pageStructInfo.findUnique({
      where: { uid: plan.pageStructUid },
      select: { data: true },
    });
    if (!pageStruct) {
      throw new HttpError(404, "PageStructInfo not found", "NOT_FOUND");
    }

    const structData = pageStruct.data as {
      width: number;
      height: number;
      paddingTop?: number;
      paddingBottom?: number;
      paddingLeft?: number;
      paddingRight?: number;
      columns: number[];
      gap: number;
      textStyle?: Record<string, unknown>;
      paragraphStyle?: Record<string, unknown>;
    };

    const documentData: Record<string, unknown> = {
      width: structData.width,
      height: structData.height,
      ...(structData.paddingTop !== undefined && { paddingTop: structData.paddingTop }),
      ...(structData.paddingBottom !== undefined && { paddingBottom: structData.paddingBottom }),
      ...(structData.paddingLeft !== undefined && { paddingLeft: structData.paddingLeft }),
      ...(structData.paddingRight !== undefined && { paddingRight: structData.paddingRight }),
      columns: structData.columns,
      gap: structData.gap,
      ...(structData.paragraphStyle && { paragraphStyle: structData.paragraphStyle }),
      ...(structData.textStyle && { textStyle: structData.textStyle }),
      children: [] as unknown[],
    };

    // 치환 맵
    const pubDate = plan.publish.pubDate;
    const replacements: Record<string, string> = {
      "$PG$": String(plan.page),
      "$SEC$": plan.section.name,
      "$SECPG$": String(plan.sectionPage),
      "$EDT$": edition.name,
      "$PNUM$": String(plan.publish.pressNum),
      "$TITLE$": plan.pageName ?? "",
      "$PYY$": pubDate.slice(0, 4),
      "$PMM$": String(parseInt(pubDate.slice(4, 6))),
      "$PDD$": String(parseInt(pubDate.slice(6, 8))),
    };

    // 2. 면머리 또는 템플릿에서 header 추출 + 결합
    let headerBoxes: unknown[] = [];
    let templateBoxes: unknown[] = [];

    if (plan.pageHeaderUid) {
      headerBoxes = await this._loadAndExtractHeaders(plan.pageHeaderUid);
    } else if (plan.pageTemplateUid) {
      const template = await prisma.pageTemplate.findUnique({
        where: { uid: plan.pageTemplateUid },
        select: { pageHeaderUid: true },
      });
      if (template?.pageHeaderUid) {
        headerBoxes = await this._loadAndExtractHeaders(template.pageHeaderUid);
      }
      templateBoxes = await this._loadAndExtractNonHeaders(plan.pageTemplateUid);
    } else {
      throw new HttpError(
        422,
        "DailyPlan에 PageHeader 또는 PageTemplate이 지정되어 있지 않습니다.",
        "INITIAL_SOURCE_MISSING",
      );
    }

    // 3. 텍스트 치환
    //    - 'page' 모드: 헤더 박스에만 치환 적용 후 결합
    //    - 'ad' 모드: 헤더 박스를 먼저 결합한 후 전체 children에 치환 적용
    const headerChildren = [...(documentData["children"] as unknown[]), ...headerBoxes];
    documentData["children"] = headerChildren;
    if (mode === "page") {
      applyTextReplacements(headerBoxes, replacements);
    } else {
      applyTextReplacements(documentData["children"] as unknown[], replacements);
    }

    // 4. 템플릿의 경우 header 제거한 나머지 박스 결합
    if (templateBoxes.length > 0) {
      const allChildren = [...(documentData["children"] as unknown[]), ...templateBoxes];
      documentData["children"] = allChildren;
    }

    // 5. 광고 박스 생성
    if (plan.adInfoUid) {
      const adInfo = await prisma.adInfo.findUnique({
        where: { uid: plan.adInfoUid },
        select: { width: true, height: true },
      });
      if (adInfo) {
        const adBox = buildAdBox(adInfo.width, adInfo.height, plan.sectionPage, structData);
        const allChildren = [...(documentData["children"] as unknown[]), adBox];
        documentData["children"] = allChildren;
      }
    }

    logger.log("Initial layout built", { planUid, editionUid, childCount: (documentData["children"] as unknown[]).length });
    return documentData;
  };

  /**
   * PageHeader storage 파일에서 role="header"인 박스를 추출하여 반환.
   *
   * @param pageHeaderUid - PageHeader uid
   * @returns header role 박스 배열
   * @throws HttpError 500 if storage 파일 읽기 실패
   */
  private _loadAndExtractHeaders = async (pageHeaderUid: string): Promise<unknown[]> => {
    const headerPath = buildStoragePath("header", this._companyUid, pageHeaderUid, "json");
    let buffer: Buffer;
    try {
      buffer = await storage.read(headerPath);
    } catch {
      throw new HttpError(500, "PageHeader 파일을 읽을 수 없습니다.", "HEADER_FILE_MISSING");
    }

    const headerDoc = JSON.parse(buffer.toString("utf-8")) as { children?: unknown[] };
    const children = headerDoc.children ?? [];
    return extractHeaderBoxes(children);
  };

  /**
   * PageTemplate storage 파일에서 role="header"인 박스를 제거한 나머지를 반환.
   *
   * @param pageTemplateUid - PageTemplate uid
   * @returns header가 제거된 박스 배열
   * @throws HttpError 500 if storage 파일 읽기 실패
   */
  private _loadAndExtractNonHeaders = async (pageTemplateUid: string): Promise<unknown[]> => {
    const templatePath = buildStoragePath("template", this._companyUid, pageTemplateUid, "json");
    let buffer: Buffer;
    try {
      buffer = await storage.read(templatePath);
    } catch {
      throw new HttpError(500, "PageTemplate 파일을 읽을 수 없습니다.", "TEMPLATE_FILE_MISSING");
    }

    const templateDoc = JSON.parse(buffer.toString("utf-8")) as { children?: unknown[] };
    const children = templateDoc.children ?? [];
    return removeHeaderBoxes(children);
  };
}