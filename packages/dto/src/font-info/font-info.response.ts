/**
 * Response types for the font info domain.
 * @module font-info/font-info.response
 */

/** Single font info item. */
export type FontInfoResponse = {
  uid: string;
  companyUid: string;
  companyName: string;
  name: string;
  description: string | null;
  fileName: string;
  fileSize: number;
  extension: string;
  sort: number;
  isUse: boolean;
  createdAt: Date;
  updatedAt: Date;
};

/** List wrapper for GET / */
export type FontInfoListResponse = {
  items: FontInfoResponse[];
  total: number;
  page?: number;
  limit?: number;
};

/**
 * 폰트 정보 메타 응답.
 *
 * `init()` 재호출 시 데이터 갱신 필요 여부를 판단하기 위해
 * 회사 내 폰트의 `updatedAt` 최대값만 반환한다.
 */
export type FontMetaResponse = {
  updatedAt: Date;
};