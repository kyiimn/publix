import { prisma } from "@paper-gen/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { buildStoragePath, buildStorageDir } from "@paper-gen/storage";
import { join } from "node:path";
import { storage } from "@/lib/storage";
import {
  extractHeaderBoxes,
  removeHeaderBoxes,
  applyTextReplacements,
  buildAdBox,
  extractAdBoxes,
  removeAdBoxes,
  lockAllChildren,
} from "./layout-sync-helpers";

const logger = createLogger("InitialLayoutBuilder");

/** InitialLayoutBuilder가 동작할 모드. */
export type LayoutBuilderMode = "page" | "ad";

/**
 * PagePlan + EditionInfo로부터 초기 지면 데이터를 조립하는 빌더.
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
 * @param planUid - PagePlan uid
 * @param editionUid - EditionInfo uid
 * @param mode - `'page'` (헤더만 치환) 또는 `'ad'` (전체 children 치환)
 * @returns 조립된 초기 지면 데이터
 * @throws HttpError 422 if PagePlan에 pageHeaderUid도 pageTemplateUid도 없음
 * @throws HttpError 500 if storage 파일 읽기 실패
 */
export class InitialLayoutBuilder {
  /**
   * @param companyUid - 회사 범위 (storage 경로 구성용)
   */
  constructor(private readonly _companyUid: string) { }

  build = async (planUid: string, editionUid: string, mode: LayoutBuilderMode = "page"): Promise<Record<string, unknown>> => {
    const [plan, edition] = await Promise.all([
      prisma.pagePlan.findUnique({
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
      throw new HttpError(404, "PagePlan not found", "NOT_FOUND");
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
        "PagePlan에 PageHeader 또는 PageTemplate이 지정되어 있지 않습니다.",
        "INITIAL_SOURCE_MISSING",
      );
    }

    // 3. 텍스트 치환 ('page' 모드에서만, role="header" 박스에만 적용)
    if (mode === "page") {
      applyTextReplacements(headerBoxes, replacements);
    }

    documentData["children"] = [...(documentData["children"] as unknown[]), ...headerBoxes];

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
   * 페이지 지면 JSON과 광고 지면 JSON을 로드하여 결합한 미리보기 데이터를 생성한다.
   *
   * 1. PageLayout uid로 저장된 페이지 지면 JSON 파일 로드
   * 2. PageLayoutAd uid로 저장된 광고 지면 JSON 파일 로드 (있을 경우)
   * 3. 광고 지면에서 role="ad" 박스 추출
   * 4. 페이지 지면에서 기존 role="ad" 박스 제거
   * 5. 추출한 광고 박스를 페이지 지면 children 끝에 추가
   *
   * @param pageLayoutUid - PageLayout uid
   * @param pageLayoutAdUid - PageLayoutAd uid (nullable — 광고가 없는 면)
   * @returns 결합된 미리보기 DocumentData
   * @throws HttpError 404 if PageLayout not found or out of company scope
   * @throws HttpError 500 if storage file read fails
   */
  buildPreview = async (
    pageLayoutUid: string,
    pageLayoutAdUid: string | null,
    includePage = true,
    includeAd = true,
  ): Promise<Record<string, unknown>> => {
    const pageLayout = await prisma.pageLayout.findUnique({
      where: { uid: pageLayoutUid },
      select: {
        version: true,
        planUid: true,
        plan: {
          select: {
            publish: { select: { pubDate: true, media: { select: { companyUid: true } } } },
          },
        },
      },
    });

    if (!pageLayout || pageLayout.plan.publish.media.companyUid !== this._companyUid) {
      throw new HttpError(404, "지면을 찾을 수 없습니다.", "NOT_FOUND");
    }

    const pubDateString = pageLayout.plan.publish.pubDate;
    const layoutDir = buildStorageDir("layout", this._companyUid, { pubDate: pubDateString });
    const layoutFileName = `${pageLayoutUid}.${pageLayout.version}.json`;

    if (!includePage) {
      if (!includeAd || pageLayoutAdUid === null) {
        return { width: 0, height: 0, columns: 1, gap: 0, children: [] };
      }
      const adDoc = await this._loadAdLayoutAsDocument(pageLayoutAdUid, pubDateString);
      const adChildren = (adDoc.children as unknown[] | undefined) ?? [];
      return { ...adDoc, children: lockAllChildren(adChildren) };
    }

    let pageBuffer: Buffer;
    try {
      pageBuffer = await storage.read(join(layoutDir, layoutFileName));
    } catch {
      throw new HttpError(500, "지면 파일을 읽을 수 없습니다.", "LAYOUT_FILE_MISSING");
    }
    const pageDoc = JSON.parse(pageBuffer.toString("utf-8")) as Record<string, unknown>;

    const pageChildren = (pageDoc.children as unknown[] | undefined) ?? [];
    const cleanedChildren = removeAdBoxes(pageChildren);

    if (!includeAd || pageLayoutAdUid === null) {
      logger.log("Preview built (no ad)", { pageLayoutUid, childCount: cleanedChildren.length });
      return { ...pageDoc, children: lockAllChildren(cleanedChildren) };
    }

    const adLayout = await prisma.pageLayoutAd.findUnique({
      where: { uid: pageLayoutAdUid },
      select: {
        plan: {
          select: {
            publish: { select: { pubDate: true, media: { select: { companyUid: true } } } },
          },
        },
      },
    });

    if (!adLayout || adLayout.plan.publish.media.companyUid !== this._companyUid) {
      logger.log("Ad layout not found, skipping ad merge", { pageLayoutAdUid });
      return { ...pageDoc, children: cleanedChildren };
    }

    const adLayoutDir = buildStorageDir("ad-layout", this._companyUid, { pubDate: pubDateString });
    const adLayoutFileName = `${pageLayoutAdUid}.json`;

    let adBuffer: Buffer;
    try {
      adBuffer = await storage.read(join(adLayoutDir, adLayoutFileName));
    } catch {
      logger.log("Ad layout file missing, skipping ad merge", { pageLayoutAdUid });
      return { ...pageDoc, children: cleanedChildren };
    }

    const adDoc = JSON.parse(adBuffer.toString("utf-8")) as { children?: unknown[] };
    const adChildren = adDoc.children ?? [];
    const adBoxes = extractAdBoxes(adChildren);

    const mergedChildren = [...cleanedChildren, ...adBoxes];

    logger.log("Preview built", { pageLayoutUid, pageLayoutAdUid, childCount: mergedChildren.length });
    return { ...pageDoc, children: lockAllChildren(mergedChildren) };
  };

  private _loadAdLayoutAsDocument = async (pageLayoutAdUid: string, pubDate: string): Promise<Record<string, unknown>> => {
    const adLayoutDir = buildStorageDir("ad-layout", this._companyUid, { pubDate });
    const adLayoutFileName = `${pageLayoutAdUid}.json`;

    let adBuffer: Buffer;
    try {
      adBuffer = await storage.read(join(adLayoutDir, adLayoutFileName));
    } catch {
      throw new HttpError(500, "광고 지면 파일을 읽을 수 없습니다.", "AD_LAYOUT_FILE_MISSING");
    }

    const adDoc = JSON.parse(adBuffer.toString("utf-8")) as Record<string, unknown>;
    logger.log("Preview built (ad only)", { pageLayoutAdUid });
    return adDoc;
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