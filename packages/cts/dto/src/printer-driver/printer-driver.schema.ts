import { z } from 'zod';
import { paginationSchema, sortOrderSchema, searchSchema, booleanFilterSchema } from '../shared/pagination.schema.js';

/**
 * 프린터 드라이버 생성 요청 스키마.
 *
 * `driver`는 프린터 드라이버의 PK이며, OS에 설치된 드라이버 이름을 그대로 사용한다.
 *
 * @example
 * // 프린터 드라이버 생성
 * {
 *   driver: "Canon iR-ADV C5535",
 *   manufacturer: "Canon",
 *   name: "캐논 컬러 복합기",
 *   isUse: true
 * }
 */
export const createPrinterDriverSchema = z.object({
  driver: z.string().min(1).max(128),
  manufacturer: z.string().min(1).max(128),
  name: z.string().min(1).max(256),
  isUse: z.boolean().default(true),
});

/** {@link createPrinterDriverSchema}에서 추론된 타입. */
export type CreatePrinterDriverRequest = z.infer<typeof createPrinterDriverSchema>;

/**
 * 프린터 드라이버 수정 요청 스키마.
 * 모든 필드는 선택적이며, PK(`driver`)는 변경할 수 없다.
 */
export const updatePrinterDriverSchema = z.object({
  manufacturer: z.string().min(1).max(128).optional(),
  name: z.string().min(1).max(256).optional(),
  isUse: z.boolean().optional(),
});

/** {@link updatePrinterDriverSchema}에서 추론된 타입. */
export type UpdatePrinterDriverRequest = z.infer<typeof updatePrinterDriverSchema>;

/**
 * 프린터 드라이버 목록 조회 쿼리 스키마.
 * `manufacturer`로 제조사 정확 일치 필터링, `search`는 드라이버명(name) 부분 일치.
 */
export const printerDriverListQuerySchema = paginationSchema.extend({
  sortBy: z.enum(['driver', 'manufacturer', 'name', 'createdAt', 'updatedAt']).default('createdAt'),
  sortOrder: sortOrderSchema.default('desc'),
  manufacturer: z.string().min(1).max(128).optional(),
  isUse: booleanFilterSchema,
}).merge(searchSchema);

/** {@link printerDriverListQuerySchema}에서 추론된 타입. */
export type PrinterDriverListQuery = z.infer<typeof printerDriverListQuerySchema>;