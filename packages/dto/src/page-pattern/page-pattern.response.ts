import type { PagePatternType, BoxPositionType } from "./page-pattern.schema.js";

/**
 * Response types for the page-pattern domain.
 * @module page-pattern/page-pattern.response
 */

/** 단일 페이지 패턴 응답. `documentData`는 storage에서 읽은 JSON 본문. */
export type PagePatternResponse = {
  uid: string;
  mediaUid: string;
  companyUid: string;
  companyName: string;
  mediaName: string;
  title: string;
  description: string | null;
  position: BoxPositionType | null;
  type: PagePatternType;
  createdUserUid: string | null;
  createdUserName: string | null;
  createdAt: string;
  updatedUserUid: string | null;
  updatedUserName: string | null;
  updatedAt: string;
  documentData?: Record<string, unknown>;
};

/** 목록 조회 응답 래퍼. */
export type PagePatternListResponse = {
  items: PagePatternResponse[];
  total: number;
  page?: number;
  limit?: number;
};