import { prisma } from "@paper-gen/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { buildStorageDir } from "@paper-gen/storage";
import { join } from "node:path";
import { storage } from "@/lib/storage";
import {
  applyTextReplacements,
  buildAdBox,
  extractAdBoxes,
  removeAdBoxes,
  lockAllChildren,
} from "./layout-sync-helpers";
import { loadHeaderDocument, loadTemplateDocument } from "./layout-doc-loader";

const logger = createLogger("InitialLayoutBuilder");

/** InitialLayoutBuilder가 동작할 모드. */
export type LayoutBuilderMode = "page" | "ad";

/**
 * PagePlan + EditionInfo로부터 초기 지면 데이터를 조립하는 빌더.
 *
 * 처리 순서:
 * 1. 면머리(PageHeader) 또는 템플릿(PageTemplate) 유틸리티로 DocumentData 로드
 *    - 유틸리티 내부에서 PageStructInfo.data로 스켈레톤을 구성하고
 *      storage 파일에서 role="header" (및 비헤더) 박스를 추출하여 주입
 * 2. 텍스트 플레이스홀더($PAGE$, $SEC$, ...) 치환
 *    - `'page'` 모드: 헤더 박스에만 치환 적용 (기본)
 *    - `'ad'` 모드: 헤더 + 템플릿 박스 전체에 치환 적용
 * 3. AdInfo로 광고 박스 생성 및 배치
 *
 * @param planUid - PagePlan uid
 * @param editionUid - EditionInfo uid
 * @param mode - `'page'` (헤더만 치환) 또는 `'ad'` (전체 children 치환)
 * @returns 조립된 초기 지면 데이터
 * @throws HttpError 422 if PagePlan에 pageHeaderUid도 pageTemplateUid도 없음
 * @throws HttpError 500 if storage 파일 읽기 실패
 */
export class InitialLayoutBuilder {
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

    // 1. 면머리 또는 템플릿 유틸리티로 DocumentData 로드 (스켈레톤 + 박스 주입)
    let documentData: Record<string, unknown>;
    if (plan.pageHeaderUid) {
      documentData = await loadHeaderDocument(this._companyUid, plan.pageHeaderUid);
    } else if (plan.pageTemplateUid) {
      documentData = await loadTemplateDocument(this._companyUid, plan.pageTemplateUid);
    } else {
      throw new HttpError(
        422,
        "PagePlan에 PageHeader 또는 PageTemplate이 지정되어 있지 않습니다.",
        "INITIAL_SOURCE_MISSING",
      );
    }

    // 2. 텍스트 플레이스홀더 치환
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
    const children = (documentData["children"] as unknown[]) ?? [];
    if (mode === "page") {
      // filter()가 새 배열을 반환하므로 in-place 치환 결과를 원본 children에 매핑해야 documentData에 반영됨
      const replacedHeaders = applyTextReplacements(
        children.filter((c) => (c as { role?: string }).role === "header"),
        replacements,
      );
      let hi = 0;
      for (let i = 0; i < children.length; i += 1) {
        if ((children[i] as { role?: string }).role === "header") {
          children[i] = replacedHeaders[hi++];
        }
      }
    } else {
      // children === documentData["children"], in-place 반영
      applyTextReplacements(children, replacements);
    }

    // 3. 광고 박스 생성
    if (plan.adInfoUid) {
      const adInfo = await prisma.adInfo.findUnique({
        where: { uid: plan.adInfoUid },
        select: { width: true, height: true },
      });
      if (adInfo) {
        const pageStruct = await prisma.pageStructInfo.findUnique({
          where: { uid: plan.pageStructUid },
          select: { data: true },
        });
        if (pageStruct) {
          const structData = pageStruct.data as {
            width: number;
            height: number;
            paddingLeft?: number;
            paddingRight?: number;
            paddingBottom?: number;
          };
          const adBox = buildAdBox(Number(adInfo.width), Number(adInfo.height), plan.sectionPage, structData);
          documentData["children"] = [...(documentData["children"] as unknown[]), adBox];
        }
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
}