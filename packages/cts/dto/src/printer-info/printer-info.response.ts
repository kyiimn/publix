/**
 * Response types for the printer-info domain.
 * @module printer-info/printer-info.response
 */

import type { NetworkPrinterType } from "./printer-info.enum.js";

/** 단일 프린터 정보 응답. 프린터 정보는 매체(media)에 속하며 프린터 드라이버를 참조한다. */
export type PrinterInfoResponse = {
  uid: string; // PK — uuid
  mediaUid: string; // FK → MediaInfo.uid
  printerDriverUid: string; // FK → PrinterDriver.driver (VarChar(128))
  /** 드라이버 표시 이름 (PrinterDriver.name). join 시 포함. */
  driverName?: string;
  /** 드라이버 제조사 (PrinterDriver.manufacturer). join 시 포함. */
  driverManufacturer?: string;
  name: string;
  /** 프린터 IP (IPv4). 필수 항목. */
  ip: string;
  port: number;
  /** 네트워크 프린터 프로토콜 타입. Prisma enum NetworkPrinterType과 동기화. */
  type: NetworkPrinterType;
  /** LPD 원격 큐명. type이 LPD일 때만 존재하며 `lpd://{ip}:{port}/{queueName}` URI에 사용된다. */
  queueName: string | null;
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

/** 프린터 접속확인 결과. 접속 실패도 정상 응답(200)으로 반환된다. */
export type CheckPrinterConnectionResponse = {
  /** TCP 연결 성공 여부 */
  reachable: boolean;
  /** 연결 소요 시간 (ms). 성공 시에만 존재. */
  latencyMs?: number;
  /** 실패 사유 (사용자 표시용 한글 메시지). reachable=true면 없음. */
  message?: string;
};