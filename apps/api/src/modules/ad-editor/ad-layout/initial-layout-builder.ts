import { prisma } from "@/lib/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { storage, buildStoragePath } from "@/modules/storage";

const logger = createLogger("AdInitialLayoutBuilder");

/** BoxData와 그 children을 포함한 지면 데이터의 JSON 표현. */
type LayoutDocumentData = Record<string, unknown>;

/** BoxData의 children이 될 수 있는 타입 (재귀 순회용). */
type LayoutChild = { type: string; role?: string; children?: LayoutChild[] | unknown };

/**
 * 텍스트 치환 맵: 헤더 내의 플레이스홀더를 실제 값으로 변환한다.
 *
 * @param docData - 헤더 지면 데이터 (mutation 대상)
 * @param replacements - 플레이스홀더 → 실제 값 매핑
 */
const applyTextReplacements = (docData: LayoutDocumentData, replacements: Record<string, string>): void => {
  const replaceInString = (s: string): string => {
    let result = s;
    for (const [key, value] of Object.entries(replacements)) {
      result = result.replaceAll(key, value);
    }
    return result;
  };

  const replaceInChildren = (child: unknown): unknown => {
    if (typeof child === "string") return replaceInString(child);
    if (Array.isArray(child)) return child.map(replaceInChildren);
    if (child && typeof child === "object") {
      const obj = child as Record<string, unknown>;
      const next: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(obj)) {
        if (k === "content" && typeof v === "string") {
          next[k] = replaceInString(v);
        } else if (k === "content" && Array.isArray(v)) {
          next[k] = v.map((item): unknown => {
            if (typeof item === "string") return replaceInString(item);
            if (item && typeof item === "object" && "content" in item) {
              const block = item as Record<string, unknown>;
              return { ...block, content: replaceInString(String(block.content)) };
            }
            return item;
          });
        } else {
          next[k] = replaceInChildren(v);
        }
      }
      return next;
    }
    return child;
  };

  const children = docData["children"];
  if (Array.isArray(children)) {
    docData["children"] = children.map(replaceInChildren);
  }
};

/**
 * children 배열에서 role이 "header"인 박스를 추출하여 반환하고,
 * 원본 children에서는 제거한다.
 *
 * @param children - BoxData 배열
 * @returns 추출된 header 박스 배열
 */
const extractHeaderBoxes = (children: unknown[]): unknown[] => {
  const headers: unknown[] = [];
  const remaining: unknown[] = [];
  for (const child of children) {
    if (child && typeof child === "object" && "role" in child && (child as { role: string }).role === "header") {
      headers.push(child);
    } else {
      remaining.push(child);
    }
  }
  return headers;
};

/**
 * children 배열에서 role이 "header"인 박스를 제거한 나머지를 반환한다.
 *
 * @param children - BoxData 배열
 * @returns header가 제거된 children 배열
 */
const removeHeaderBoxes = (children: unknown[]): unknown[] => {
  return children.filter((child): boolean => {
    if (child && typeof child === "object" && "role" in child) {
      return (child as { role: string }).role !== "header";
    }
    return true;
  });
};

/**
 * DailyPlan + EditionInfo로부터 초기 지면 데이터를 조립하는 빌더.
 *
 * 처리 순서:
 * 1. PageStructInfo.data로 기본 DocumentData 생성
 * 2. 면머리(PageHeader) 또는 템플릿(PageTemplate → PageHeader)에서 header 박스 추출
 * 3. 헤더 박스 내 텍스트 플레이스홀더($PAGE$, $SEC$, ...) 치환
 * 4. 템플릿의 경우 header를 제거한 나머지 박스 결합
 * 5. AdInfo로 광고 박스 생성 및 배치
 *
 * @param planUid - DailyPlan uid
 * @param editionUid - EditionInfo uid
 * @returns 조립된 초기 지면 데이터
 * @throws HttpError 422 if DailyPlan에 pageHeaderUid도 pageTemplateUid도 없음
 * @throws HttpError 500 if storage 파일 읽기 실패
 */
export class AdInitialLayoutBuilder {
  /**
   * @param companyUid - 회사 범위 (storage 경로 구성용)
   */
  constructor(private readonly _companyUid: string) { }

  build = async (planUid: string, editionUid: string): Promise<Record<string, unknown>> => {
    const [plan, edition] = await Promise.all([
      prisma.dailyPlan.findUnique({
        where: { uid: planUid },
        select: {
          page: true,
          sectionPage: true,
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

    // 3. 헤더 박스 텍스트 치환
    const headerChildren = [...(documentData["children"] as unknown[]), ...headerBoxes];
    documentData["children"] = headerChildren;
    applyTextReplacements(documentData, replacements);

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
        const adBox = this._buildAdBox(adInfo.width, adInfo.height, plan.sectionPage, structData);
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

  /**
   * 광고 박스를 생성하여 배치한다.
   *
   * 지면 하단을 기준으로 섹션면이 홀수면 오른쪽, 짝수면 왼쪽에 배치.
   * position은 absolute, role은 "ad".
   *
   * @param adWidth - 광고 너비 (mm)
   * @param adHeight - 광고 높이 (mm)
   * @param sectionPage - 섹션면 번호 (홀짝 판별)
   * @param structData - 지면 구조 데이터 (너비, 높이, 패딩)
   * @returns 광고 박스 BoxData
   */
  private _buildAdBox = (
    adWidth: number,
    adHeight: number,
    sectionPage: number,
    structData: { width: number; height: number; paddingLeft?: number; paddingRight?: number; paddingBottom?: number },
  ): Record<string, unknown> => {
    const pageWidth = structData.width;
    const pageHeight = structData.height;
    const padLeft = structData.paddingLeft ?? 0;
    const padRight = structData.paddingRight ?? 0;
    const padBottom = structData.paddingBottom ?? 0;

    const isOdd = sectionPage % 2 === 1;
    const left = isOdd
      ? pageWidth - padRight - adWidth
      : padLeft;
    const top = pageHeight - padBottom - adHeight;

    return {
      type: "box",
      left,
      top,
      width: adWidth,
      height: adHeight,
      position: "absolute",
      role: "ad",
      zIndex: 0,
      children: [],
    };
  };
}