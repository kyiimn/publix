import { prisma } from "@paper-gen/db";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "@/lib/http-error";
import { buildStoragePath } from "@paper-gen/storage";
import { storage } from "@/lib/storage";
import { extractHeaderBoxes, removeHeaderBoxes } from "./layout-sync-helpers";

const logger = createLogger("LayoutDocLoader");

/**
 * PageStructInfo.data 컬럼의 구조 (지면 데이터 스켈레톤 생성용).
 */
type PageStructData = {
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

/**
 * PageStructInfo.data로 DocumentData 스켈레톤을 구성한다.
 * children은 빈 배열이며, width/height/padding/columns/gap/textStyle/paragraphStyle이 주입된다.
 *
 * @param pageStructUid - PageStructInfo uid
 * @returns 스켈레톤 DocumentData
 * @throws HttpError 404 if PageStructInfo not found
 */
const buildSkeleton = async (pageStructUid: string): Promise<Record<string, unknown>> => {
  const pageStruct = await prisma.pageStructInfo.findUnique({
    where: { uid: pageStructUid },
    select: { data: true },
  });
  if (!pageStruct) {
    throw new HttpError(404, "PageStructInfo not found", "NOT_FOUND");
  }
  const d = pageStruct.data as PageStructData;
  return {
    width: d.width,
    height: d.height,
    ...(d.paddingTop !== undefined && { paddingTop: d.paddingTop }),
    ...(d.paddingBottom !== undefined && { paddingBottom: d.paddingBottom }),
    ...(d.paddingLeft !== undefined && { paddingLeft: d.paddingLeft }),
    ...(d.paddingRight !== undefined && { paddingRight: d.paddingRight }),
    columns: d.columns,
    gap: d.gap,
    ...(d.paragraphStyle && { paragraphStyle: d.paragraphStyle }),
    ...(d.textStyle && { textStyle: d.textStyle }),
    children: [] as unknown[],
  };
};

/**
 * storage에서 지정 타입의 파일을 읽어 파싱한다.
 *
 * @param companyUid - 회사 범위
 * @param type - storage 파일 타입 ("header" | "template")
 * @param uid - 파일 식별자 (PageHeader uid 또는 PageTemplate uid)
 * @returns 파싱된 DocumentData
 * @throws HttpError 500 if storage 파일 읽기 실패
 */
const readStorageDoc = async (
  companyUid: string,
  type: "header" | "template",
  uid: string,
): Promise<Record<string, unknown>> => {
  const filePath = buildStoragePath(type, companyUid, uid, "json");
  let buffer: Buffer;
  try {
    buffer = await storage.read(filePath);
  } catch {
    const code = type === "header" ? "HEADER_FILE_MISSING" : "TEMPLATE_FILE_MISSING";
    const msg = type === "header" ? "PageHeader 파일을 읽을 수 없습니다." : "PageTemplate 파일을 읽을 수 없습니다.";
    throw new HttpError(500, msg, code);
  }
  return JSON.parse(buffer.toString("utf-8")) as Record<string, unknown>;
};

/**
 * 면머리(PageHeader) storage 파일에서 지면 데이터를 로드한다.
 *
 * 처리 순서:
 * 1. PageHeader.pageStructUid → PageStructInfo.data로 스켈레톤 구성
 * 2. storage에서 면머리 파일 읽기 → role="header" 박스만 추출
 * 3. 스켈레톤에 박스 주입 → DocumentData 반환
 *
 * @param companyUid - 회사 범위
 * @param pageHeaderUid - PageHeader uid
 * @returns 면머리 지면 데이터
 * @throws HttpError 404 if PageStructInfo not found
 * @throws HttpError 500 if storage 파일 읽기 실패
 */
export const loadHeaderDocument = async (
  companyUid: string,
  pageHeaderUid: string,
): Promise<Record<string, unknown>> => {
  const header = await prisma.pageHeader.findUnique({
    where: { uid: pageHeaderUid },
    select: { pageStructUid: true },
  });
  if (!header || !header.pageStructUid) {
    throw new HttpError(404, "PageHeader not found or has no pageStructUid", "NOT_FOUND");
  }

  const doc = await buildSkeleton(header.pageStructUid);
  const stored = await readStorageDoc(companyUid, "header", pageHeaderUid);
  const headerBoxes = extractHeaderBoxes((stored.children as unknown[] | undefined) ?? []);

  doc["children"] = headerBoxes;
  logger.debug("Header document loaded", { pageHeaderUid, childCount: headerBoxes.length });
  return doc;
};

/**
 * 템플릿(PageTemplate) storage 파일에서 지면 데이터를 로드한다.
 *
 * 처리 순서:
 * 1. PageTemplate.pageHeaderUid → PageHeader.pageStructUid로 스켈레톤 구성
 *    (loadHeaderDocument를 내부적으로 호출하여 role="header" 박스를 주입)
 * 2. storage에서 템플릿 파일 읽기 → role="header" 제외 박스 추출
 * 3. 스켈레톤에 비헤더 박스 주입 → DocumentData 반환
 *
 * @param companyUid - 회사 범위
 * @param pageTemplateUid - PageTemplate uid
 * @returns 템플릿 지면 데이터
 * @throws HttpError 404 if PageTemplate/PageHeader/PageStructInfo not found
 * @throws HttpError 500 if storage 파일 읽기 실패
 */
export const loadTemplateDocument = async (
  companyUid: string,
  pageTemplateUid: string,
): Promise<Record<string, unknown>> => {
  const template = await prisma.pageTemplate.findUnique({
    where: { uid: pageTemplateUid },
    select: { pageHeaderUid: true },
  });
  if (!template || !template.pageHeaderUid) {
    throw new HttpError(404, "PageTemplate not found or has no pageHeaderUid", "NOT_FOUND");
  }

  // 면머리 유틸리티로 스켈레톤 + 헤더 박스 로드
  const doc = await loadHeaderDocument(companyUid, template.pageHeaderUid);

  // 템플릿 파일에서 role="header" 제외 박스 추출 → 주입
  const stored = await readStorageDoc(companyUid, "template", pageTemplateUid);
  const nonHeaderBoxes = removeHeaderBoxes((stored.children as unknown[] | undefined) ?? []);

  doc["children"] = [...(doc["children"] as unknown[]), ...nonHeaderBoxes];
  logger.debug("Template document loaded", { pageTemplateUid, childCount: (doc["children"] as unknown[]).length });
  return doc;
};