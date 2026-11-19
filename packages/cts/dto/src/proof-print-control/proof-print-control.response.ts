import type { ProofPrintPageType, ProofPrintStatus } from "./proof-print-control.enum.js";

/** 교정지 출력 상태 한글 라벨. */
export const PROOF_PRINT_STATUS_LABELS: Record<ProofPrintStatus, string> = {
  INIT: "대기",
  PRESS_PDF_GEN: "인쇄PDF 생성",
  PRINTING: "출력중",
  SUCCESS: "완료",
  ERROR: "오류",
};

/** 교정지 출력 상태 배지 스타일. */
export const PROOF_PRINT_STATUS_STYLES: Record<ProofPrintStatus, string> = {
  INIT: "bg-muted text-muted-foreground",
  PRESS_PDF_GEN: "bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200",
  PRINTING: "bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200",
  SUCCESS: "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200",
  ERROR: "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200",
};

/**
 * 교정지 출력 컨트롤 응답.
 * `ProofPrintControl` 모델(`packages/cts/db/prisma/schema.prisma`)의 API 노출 형태.
 * DateTime 필드는 ISO 8601 문자열로 직렬화된다.
 */
export type ProofPrintControlResponse = {
  uid: string;
  mediaUid: string;
  printerUid: string;
  pageType: ProofPrintPageType;
  targetUid: string;
  status: ProofPrintStatus;
  printedUserUid: string;
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
};

export type ProofPrintControlListResponse = {
  items: ProofPrintControlResponse[];
  total: number;
};

/**
 * 교정지 출력 현황 목록 행 (공정모니터링).
 * `pageType`/`targetUid`를 경유해 PageLayout 또는 PageLayoutAd를 조인하여
 * 게재일·면·판 정보를 평탄화한 형태.
 */
export type ProofPrintControlRow = {
  uid: string;
  mediaUid: string;
  printerName: string;
  pageType: ProofPrintPageType;
  targetUid: string;
  status: ProofPrintStatus;
  /** 출력 지시자 이름 (UserInfo.name) */
  printedUserName: string;
  /** 게재일 (YYYYMMDD). PagePlan → Publish 경유 */
  pubDate: string;
  /** 면 번호. PagePlan 경유 */
  page: number;
  /** 섹션명 + 섹션면. 예: "A1" */
  sectionName: string;
  sectionPage: number;
  /** 판 uid */
  editionUid: string;
  /** 판 이름 */
  editionName: string;
  /** 면명 */
  pageName: string | null;
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
};

export type ProofPrintControlRowListResponse = {
  items: ProofPrintControlRow[];
  total: number;
};