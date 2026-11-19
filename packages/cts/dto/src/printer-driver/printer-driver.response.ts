/**
 * Response types for the printer-driver domain.
 * @module printer-driver/printer-driver.response
 */

/** 단일 프린터 드라이버 응답. */
export type PrinterDriverResponse = {
  driver: string; // PK — OS에 설치된 프린터 드라이버 이름
  manufacturer: string;
  name: string;
  isUse: boolean;
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
};

/** 목록 조회 응답 래퍼. */
export type PrinterDriverListResponse = {
  items: PrinterDriverResponse[];
  total: number;
  page?: number;
  limit?: number;
};

/** CUPS 동기화 결과. */
export type SyncPrinterDriverResponse = {
  /** CUPS에서 조회되어 추가/갱신된 드라이버 수 (IPP Everywhere 포함). */
  synced: number;
  /** CUPS에서 사라져 비활성화(isUse=false) 처리된 드라이버 수. */
  disabled: number;
  /** CUPS에서 제외되었으나 다른 곳에서 참조 중이어서 삭제하지 못한 드라이버 목록. */
  blocked: string[];
  /** 전체 드라이버 수 (동기화 후). */
  total: number;
};