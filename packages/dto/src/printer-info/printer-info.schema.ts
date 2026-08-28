import { z } from "zod";
import { paginationSchema, sortOrderSchema, searchSchema, booleanFilterSchema } from "../shared/pagination.schema.js";

/** 기본 프린터 포트 범위의 최솟값 (well-known 포트 포함). */
const PORT_MIN = 1;
/** 기본 프린터 포트 범위의 최댓값. */
const PORT_MAX = 65535;

/**
 * 프린터 정보 생성 요청 스키마.
 *
 * `printerDriverUid`는 `PrinterDriver.driver`(OS에 설치된 드라이버 이름, VarChar(128))를 참조하는 FK이며
 * UUID가 아닌 문자열이다. `ip`는 선택적이며 IPv4 형식만 허용한다.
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
 *   sort: 0,
 *   isUse: true
 * }
 */
export const createPrinterInfoSchema = z.object({
  mediaUid: z.string().uuid(),
  printerDriverUid: z.string().min(1).max(128),
  name: z.string().min(1).max(128),
  ip: z.string().ipv4().optional(),
  port: z.number().int().min(PORT_MIN).max(PORT_MAX),
  sort: z.number().int().default(0),
  isUse: z.boolean().default(true),
});

/** {@link createPrinterInfoSchema}에서 추론된 타입. */
export type CreatePrinterInfoRequest = z.infer<typeof createPrinterInfoSchema>;

/**
 * 프린터 정보 수정 요청 스키마.
 * `name`은 unique 키 (mediaUid, name)의 일부이므로 의도적으로 제외되어 변경할 수 없다.
 * `mediaUid`, `printerDriverUid`도 FK이므로 수정 대상에서 제외한다.
 */
export const updatePrinterInfoSchema = z.object({
  ip: z.string().ipv4().nullable().optional(),
  port: z.number().int().min(PORT_MIN).max(PORT_MAX).optional(),
  sort: z.number().int().optional(),
  isUse: z.boolean().optional(),
});

/** {@link updatePrinterInfoSchema}에서 추론된 타입. */
export type UpdatePrinterInfoRequest = z.infer<typeof updatePrinterInfoSchema>;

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