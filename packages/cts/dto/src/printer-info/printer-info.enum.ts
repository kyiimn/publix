/**
 * Shared enums for the printer-info domain.
 * @module printer-info/printer-info.enum
 */

/**
 * 네트워크 프린터 프로토콜 타입.
 * Prisma `NetworkPrinterType` enum(`packages/cts/db/prisma/schema.prisma`)과 동기화되어야 한다.
 *
 * @example
 * // 프린터 정보 생성 요청 본문
 * { type: NetworkPrinterType.JET_DIRECT, ip: "192.168.10.24", port: 9100 }
 */
export const NetworkPrinterType = {
  JET_DIRECT: "JetDirect",
  IPP: "IPP",
  LPD: "LPD",
} as const;

export type NetworkPrinterType = (typeof NetworkPrinterType)[keyof typeof NetworkPrinterType];