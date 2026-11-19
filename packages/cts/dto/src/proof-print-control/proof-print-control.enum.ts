/**
 * Shared enums for the proof-print-control domain.
 * @module proof-print-control/proof-print-control.enum
 */

/**
 * 교정지 출력 대상 페이지 타입.
 * Prisma `ProofPrintPageType` enum(`packages/cts/db/prisma/schema.prisma`)과 동기화되어야 한다.
 *
 * @example
 * // 면 레이아웃 교정지 출력 요청
 * { pageType: ProofPrintPageType.PAGE_LAYOUT, targetUid: "page-layout-uid" }
 */
export const ProofPrintPageType = {
  PAGE_LAYOUT: "PAGE_LAYOUT",
  PAGE_LAYOUT_AD: "PAGE_LAYOUT_AD",
} as const;

export type ProofPrintPageType = (typeof ProofPrintPageType)[keyof typeof ProofPrintPageType];

/**
 * 교정지 출력 처리 상태.
 * Prisma `ProofPrintStatus` enum(`packages/cts/db/prisma/schema.prisma`)과 동기화되어야 한다.
 *
 * 상태 전이 흐름: INIT → PRESS_PDF_GEN → PRINTING → SUCCESS / ERROR
 *
 * @example
 * // 출력 요청 직후 상태
 * { status: ProofPrintStatus.INIT }
 */
export const ProofPrintStatus = {
  INIT: "INIT",
  PRESS_PDF_GEN: "PRESS_PDF_GEN",
  PRINTING: "PRINTING",
  SUCCESS: "SUCCESS",
  ERROR: "ERROR",
} as const;

export type ProofPrintStatus = (typeof ProofPrintStatus)[keyof typeof ProofPrintStatus];