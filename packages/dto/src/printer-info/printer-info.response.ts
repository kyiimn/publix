/**
 * Response types for the printer-info domain.
 * @module printer-info/printer-info.response
 */

/** 단일 프린터 정보 응답. 프린터 정보는 매체(media)에 속하며 프린터 드라이버를 참조한다. */
export type PrinterInfoResponse = {
  uid: string; // PK — uuid
  mediaUid: string; // FK → MediaInfo.uid
  printerDriverUid: string; // FK → PrinterDriver.driver (VarChar(128))
  name: string;
  /** 프린터 IP (IPv4). 미설정 시 null. */
  ip: string | null;
  port: number;
  sort: number;
  isUse: boolean;
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
};

/** 목록 조회 응답 래퍼. */
export type PrinterInfoListResponse = {
  items: PrinterInfoResponse[];
  total: number;
  page?: number;
  limit?: number;
};