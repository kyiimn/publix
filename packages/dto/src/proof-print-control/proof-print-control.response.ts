import type { ProofPrintPageType, ProofPrintStatus } from "./proof-print-control.enum.js";

/**
 * 교정지 출력 컨트롤 응답.
 * `ProofPrintControl` 모델(`packages/db/prisma/schema.prisma`)의 API 노출 형태.
 * DateTime 필드는 ISO 8601 문자열로 직렬화된다.
 */
export type ProofPrintControlResponse = {
  uid: string;
  mediaUid: string;
  printerUid: string;
  pageType: ProofPrintPageType;
  targetUid: string;
  data: string; // JSON 직렬화된 교정지 렌더링 스냅샷 (@db.Text)
  status: ProofPrintStatus;
  printedUserUid: string;
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
};

export type ProofPrintControlListResponse = {
  items: ProofPrintControlResponse[];
  total: number;
};