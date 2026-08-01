import { z } from "zod";
import { paginationSchema, sortOrderSchema, searchSchema } from "../shared/pagination.schema.js";

/**
 * 페이지 패턴의 타입.
 * - `ELEMENT`   — 지면 내 특정 요소(boxelement) 데이터를 저장
 * - `TEXTSTYLE` — 텍스트 스타일 데이터를 저장
 */
export const pagePatternTypeSchema = z.enum(["ELEMENT", "TEXTSTYLE"]);

/** {@link pagePatternTypeSchema}에서 추론된 타입. */
export type PagePatternType = z.infer<typeof pagePatternTypeSchema>;

/**
 * 박스 위치 타입. Prisma `BoxPositionType` enum과 일치.
 * - `static`   — 일반 흐름 배치
 * - `absolute` — 절대 위치
 */
export const boxPositionTypeSchema = z.enum(["static", "absolute"]);

/** {@link boxPositionTypeSchema}에서 추론된 타입. */
export type BoxPositionType = z.infer<typeof boxPositionTypeSchema>;

/**
 * ELEMENT 패턴 생성 요청 스키마.
 *
 * `position`은 ELEMENT 패턴에서 필수이며, `documentData`에 저장되는
 * 최상위 박스의 `position` 값과 일치해야 한다.
 *
 * @example
 * // ELEMENT 패턴 생성 (position 필수)
 * {
 *   mediaUid: "a1b2c3d4-...",
 *   type: "ELEMENT",
 *   title: "기사 박스 패턴",
 *   position: "absolute",
 *   documentData: { type: "box", left: 0, top: 0, width: 391, height: 200, position: "absolute" }
 * }
 */
const createElementPatternSchema = z.object({
  mediaUid: z.string().uuid(),
  type: z.literal("ELEMENT"),
  title: z.string().min(1).max(128),
  description: z.string().max(4096).optional(),
  position: boxPositionTypeSchema,
  documentData: z.record(z.string(), z.unknown()),
});

/**
 * TEXTSTYLE 패턴 생성 요청 스키마.
 *
 * @example
 * // TEXTSTYLE 패턴 생성
 * {
 *   mediaUid: "a1b2c3d4-...",
 *   type: "TEXTSTYLE",
 *   title: "본문 명조 4급",
 *   documentData: { fontFamily: "명조", fontSize: 4, fontWeight: 400 }
 * }
 */
const createTextStylePatternSchema = z.object({
  mediaUid: z.string().uuid(),
  type: z.literal("TEXTSTYLE"),
  title: z.string().min(1).max(128),
  description: z.string().max(4096).optional(),
  position: boxPositionTypeSchema.optional(),
  documentData: z.record(z.string(), z.unknown()),
});

/**
 * 페이지 패턴 생성 요청 스키마.
 *
 * `mediaUid`는 부모 매체, `type`은 패턴 종류, `title`은 패턴 이름,
 * `documentData`는 storage에 `pattern` 타입으로 저장할 JSON 본문이다.
 *
 * ELEMENT 타입에서는 `position`이 필수이며, TEXTSTYLE 타입에서는 선택이다.
 *
 * @example
 * // ELEMENT 패턴 생성 (position 필수)
 * {
 *   mediaUid: "a1b2c3d4-...",
 *   type: "ELEMENT",
 *   title: "기사 박스 패턴",
 *   position: "absolute",
 *   documentData: { type: "box", left: 0, top: 0, width: 391, height: 200, position: "absolute" }
 * }
 *
 * @example
 * // TEXTSTYLE 패턴 생성
 * {
 *   mediaUid: "a1b2c3d4-...",
 *   type: "TEXTSTYLE",
 *   title: "본문 명조 4급",
 *   documentData: { fontFamily: "명조", fontSize: 4, fontWeight: 400 }
 * }
 */
export const createPagePatternSchema = z.discriminatedUnion("type", [
  createElementPatternSchema,
  createTextStylePatternSchema,
]);

/**
 * 페이지 패턴 수정 요청 스키마.
 * 모든 필드는 선택적이며, `description`은 `null`로 초기화 가능.
 * `documentData`가 제공되면 storage의 pattern JSON을 교체한다.
 *
 * ELEMENT 타입 패턴에서는 서버에 이미 `position`이 저장되어 있으므로, 수정 시
 * 생략하거나 새 값을 제공할 수 있다. `null`은 position 필드 초기화를 의미한다.
 */
export const updatePagePatternSchema = z.object({
  title: z.string().min(1).max(128).optional(),
  description: z.string().max(4096).optional().nullable(),
  position: boxPositionTypeSchema.optional().nullable(),
  documentData: z.record(z.string(), z.unknown()).optional(),
});

/**
 * 페이지 패턴 목록 조회 쿼리 스키마.
 * `mediaUid`로 필터링, `type`으로 패턴 종류 필터링, `search`는 title 부분 일치.
 */
export const pagePatternListQuerySchema = paginationSchema.extend({
  sortBy: z.enum(["title", "createdAt", "updatedAt"]).default("createdAt"),
  sortOrder: sortOrderSchema.default("desc"),
  mediaUid: z.string().uuid().optional(),
  type: pagePatternTypeSchema.optional(),
}).merge(searchSchema);

export type PagePatternListQuery = z.infer<typeof pagePatternListQuerySchema>;
export type CreatePagePatternRequest = z.infer<typeof createPagePatternSchema>;
export type UpdatePagePatternRequest = z.infer<typeof updatePagePatternSchema>;