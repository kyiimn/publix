/**
 * Response types for the color info domain.
 * @module color-info/color-info.response
 */

/** Single color info item. */
export type ColorInfoResponse = {
  uid: string;
  companyUid: string;
  companyName: string;
  name: string;
  description: string | null;
  cyan: number;
  magenta: number;
  yellow: number;
  black: number;
  sort: number;
  isUse: boolean;
  createdAt: Date;
  updatedAt: Date;
};

/** List wrapper for GET / */
export type ColorInfoListResponse = {
  items: ColorInfoResponse[];
  total: number;
  page?: number;
  limit?: number;
};

/**
 * 색상 정보 메타 응답.
 *
 * `init()` 재호출 시 데이터 갱신 필요 여부를 판단하기 위해
 * 회사 내 색상의 `updatedAt` 최대값만 반환한다.
 */
export type ColorMetaResponse = {
  updatedAt: Date;
};