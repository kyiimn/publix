import { z } from "zod";
import { ProofPrintPageType, ProofPrintStatus } from "./proof-print-control.enum.js";

/**
 * 교정지 출력 컨트롤 생성(요청) 스키마.
 *
 * 교정지 출력 대상(`pageType` + `targetUid`)과 사용할 프린터를 지정한다.
 *
 * @example
 * // 면 레이아웃 교정지 출력 요청
 * {
 *   mediaUid: "0c9d7a2e-5b6f-4c8a-9d1e-2f3a4b5c6d7e",
 *   printerUid: "3f1c8e64-2a7b-4d9e-b1c3-5e6f7a8b9c0d",
 *   pageType: ProofPrintPageType.PAGE_LAYOUT,
 *   targetUid: "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
 *   printedUserUid: "user-uid-1234"
 * }
 */
export const createProofPrintControlSchema = z.object({
  mediaUid: z.string().uuid(),
  printerUid: z.string().uuid(),
  pageType: z.enum([ProofPrintPageType.PAGE_LAYOUT, ProofPrintPageType.PAGE_LAYOUT_AD]),
  targetUid: z.string().uuid(),
  printedUserUid: z.string().uuid(),
});

/** {@link createProofPrintControlSchema}에서 추론된 타입. */
export type CreateProofPrintControlRequest = z.infer<typeof createProofPrintControlSchema>;

/**
 * 교정지 출력 상태 변경 요청 스키마.
 * 출력 진행(`PRESS_PDF_GEN`, `PRINTING`), 성공(`SUCCESS`), 실패(`ERROR`)로 상태를 전이할 때 사용한다.
 *
 * @example
 * // PATCH /proof-print-controls/{uid}/status
 * { status: ProofPrintStatus.SUCCESS }
 */
export const updateProofPrintControlStatusSchema = z.object({
  status: z.enum([ProofPrintStatus.INIT, ProofPrintStatus.PRESS_PDF_GEN, ProofPrintStatus.PRINTING, ProofPrintStatus.SUCCESS, ProofPrintStatus.ERROR]),
});

/** {@link updateProofPrintControlStatusSchema}에서 추론된 타입. */
export type UpdateProofPrintControlStatusRequest = z.infer<typeof updateProofPrintControlStatusSchema>;

/**
 * 교정지 출력 목록 조회 쿼리 스키마.
 * `mediaUid`는 필수 스코프이며 `pageType`, `status`, `targetUid`로 필터링한다.
 *
 * @example
 * // GET /proof-print-controls?mediaUid=0c9d7a2e-...&pageType=PAGE_LAYOUT&status=ERROR
 */
export const proofPrintControlListQuerySchema = z.object({
  mediaUid: z.string().uuid(),
  pageType: z.enum([ProofPrintPageType.PAGE_LAYOUT, ProofPrintPageType.PAGE_LAYOUT_AD]).optional(),
  status: z.enum([ProofPrintStatus.INIT, ProofPrintStatus.PRESS_PDF_GEN, ProofPrintStatus.PRINTING, ProofPrintStatus.SUCCESS, ProofPrintStatus.ERROR]).optional(),
  targetUid: z.string().uuid().optional(),
});

/** {@link proofPrintControlListQuerySchema}에서 추론된 타입. */
export type ProofPrintControlListQuery = z.infer<typeof proofPrintControlListQuerySchema>;

/**
 * 교정지 출력 현황 목록 조회 쿼리 (공정모니터링).
 * `mediaUid` + `pubDate`로 스코프를 지정한다.
 *
 * @example
 * // GET /print-control/monitor/proof-print?mediaUid=0c9d7a2e-...&pubDate=20260828
 */
export const proofPrintMonitorQuerySchema = z.object({
  mediaUid: z.string().uuid(),
  pubDate: z.string().regex(/^\d{8}$/, "pubDate must be YYYYMMDD"),
});

/** {@link proofPrintMonitorQuerySchema}에서 추론된 타입. */
export type ProofPrintMonitorQuery = z.infer<typeof proofPrintMonitorQuerySchema>;