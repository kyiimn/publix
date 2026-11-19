import { z } from "zod";
import { paginationSchema, sortOrderSchema, searchSchema, booleanFilterSchema } from "../shared/pagination.schema.js";
import { NetworkPrinterType } from "./printer-info.enum.js";

/** 기본 프린터 포트 범위의 최솟값 (well-known 포트 포함). */
const PORT_MIN = 1;
/** 기본 프린터 포트 범위의 최댓값. */
const PORT_MAX = 65535;

/**
 * 프린터 정보 생성 요청 스키마.
 *
 * `printerDriverUid`는 `PrinterDriver.driver`(OS에 설치된 드라이버 이름, VarChar(128))를 참조하는 FK이며
 * UUID가 아닌 문자열이다. `ip`는 필수이며 IPv4 형식만 허용한다.
 * `type`은 네트워크 프린터 프로토콜(JetDirect/IPP)이며 기본값은 JetDirect이다.
 * `name`은 unique 키 (mediaUid, name)의 일부이므로 생성 후 변경할 수 없다.
 *
 * @example
 * // 프린터 정보 생성
 * {
 *   mediaUid: "0c9d7a2e-5b6f-4c8a-9d1e-2f3a4b5c6d7e",
 *   printerDriverUid: "Canon iR-ADV C5535",
 *   name: "1층 컬러 복합기",
 *   ip: "192.168.10.24",
 *   port: 9100,
 *   type: NetworkPrinterType.JET_DIRECT,
 *   sort: 0,
 *   isUse: true
 * }
 */
export const createPrinterInfoSchema = z.object({
  mediaUid: z.string().uuid(),
  printerDriverUid: z.string().min(1).max(128),
  name: z.string().min(1).max(128),
  ip: z.string().ipv4(),
  port: z.number().int().min(PORT_MIN).max(PORT_MAX),
  type: z.enum([NetworkPrinterType.JET_DIRECT, NetworkPrinterType.IPP, NetworkPrinterType.LPD]).default(NetworkPrinterType.JET_DIRECT),
  /** LPD 원격 큐명. `type`이 LPD일 때만 필수이며 `lpd://{ip}:{port}/{queueName}` URI에 사용된다. */
  queueName: z.string().min(1).max(128).optional(),
  sort: z.number().int().default(0),
  isUse: z.boolean().default(true),
}).refine(
  (data) => data.type !== NetworkPrinterType.LPD || (data.queueName !== undefined && data.queueName.length > 0),
  {
    message: "LPD 프로토콜에서는 원격 큐명(queueName)이 필수입니다.",
    path: ["queueName"],
  },
);

/** {@link createPrinterInfoSchema}에서 추론된 타입. */
export type CreatePrinterInfoRequest = z.infer<typeof createPrinterInfoSchema>;

/**
 * 프린터 정보 수정 요청 스키마.
 * `name`은 unique 키 (mediaUid, name)의 일부이지만 매체(mediaUid)가 수정 시 고정되므로
 * 프린터명 변경을 허용한다. 동일 매체 내 중복 이름은 422(DUPLICATE)로 반환된다.
 * `mediaUid`, `printerDriverUid`는 FK이므로 수정 대상에서 제외한다.
 */
export const updatePrinterInfoSchema = z.object({
  name: z.string().min(1).max(128).optional(),
  ip: z.string().ipv4().optional(),
  port: z.number().int().min(PORT_MIN).max(PORT_MAX).optional(),
  type: z.enum([NetworkPrinterType.JET_DIRECT, NetworkPrinterType.IPP, NetworkPrinterType.LPD]).optional(),
  /** LPD 원격 큐명. `type`이 LPD일 때만 필수이며 `lpd://{ip}:{port}/{queueName}` URI에 사용된다. */
  queueName: z.string().min(1).max(128).nullable().optional(),
  sort: z.number().int().optional(),
  isUse: z.boolean().optional(),
}).refine(
  (data) => data.type !== NetworkPrinterType.LPD || (data.queueName !== undefined && data.queueName !== null && data.queueName.length > 0),
  {
    message: "LPD 프로토콜에서는 원격 큐명(queueName)이 필수입니다.",
    path: ["queueName"],
  },
);

/** {@link updatePrinterInfoSchema}에서 추론된 타입. */
export type UpdatePrinterInfoRequest = z.infer<typeof updatePrinterInfoSchema>;

/** 기본 프린터 접속확인 타임아웃 (ms). */
export const PRINTER_CONNECTION_TIMEOUT_MS = 5000;

/**
 * 프린터 접속확인 요청 스키마.
 * 저장 전 임의 값으로 접속을 테스트하므로 uid를 받지 않고 type/ip/port를 직접 받는다.
 *
 * @example
 * // POST /admin/printer-info/check-connection
 * { type: NetworkPrinterType.JET_DIRECT, ip: "192.168.10.24", port: 9100 }
 */
export const checkPrinterConnectionSchema = z.object({
  type: z.enum([NetworkPrinterType.JET_DIRECT, NetworkPrinterType.IPP, NetworkPrinterType.LPD]),
  ip: z.string().ipv4(),
  port: z.number().int().min(PORT_MIN).max(PORT_MAX),
});

/** {@link checkPrinterConnectionSchema}에서 추론된 타입. */
export type CheckPrinterConnectionRequest = z.infer<typeof checkPrinterConnectionSchema>;

/**
 * 프린터 정보 목록 조회 쿼리 스키마.
 * `mediaUid`, `printerDriverUid`로 정확 일치 필터링, `search`는 프린터명(name) 부분 일치.
 *
 * @example
 * // GET /printer-infos?mediaUid=0c9d7a2e-...&isUse=true&search=복합기
 */
export const printerInfoListQuerySchema = paginationSchema.extend({
  sortBy: z.enum(["sort", "name", "port", "createdAt", "updatedAt"]).default("sort"),
  sortOrder: sortOrderSchema.default("asc"),
  mediaUid: z.string().uuid().optional(),
  printerDriverUid: z.string().min(1).max(128).optional(),
}).merge(searchSchema).extend({
  isUse: booleanFilterSchema,
});

/** {@link printerInfoListQuerySchema}에서 추론된 타입. */
export type PrinterInfoListQuery = z.infer<typeof printerInfoListQuerySchema>;