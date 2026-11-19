import type { Request, Response, NextFunction } from "express";
import { Prisma } from "@publix/cts-db";

/**
 * Prisma `Decimal` 필드를 JSON 응답에서 native `number`로 자동 직렬화하는 Express 미들웨어.
 *
 * Prisma가 `Decimal @db.Decimal(p,s)` 컬럼을 읽을 때 반환하는 `Prisma.Decimal` 객체는
 * 기본 `JSON.stringify`에서 문자열로 직렬화된다. 프론트엔드/DTO의 `number` 타입 계약을
 * 유지하기 위해 응답 본문 직전에 `Prisma.Decimal`을 `number`로 변환한다.
 *
 * 변환 규칙:
 * - `Prisma.Decimal` 인스턴스 → `Number(decimal)` (정밀도 손실 가능; Decimal(6,1) 범위 내에서는 안전)
 * - 배열/객체는 재귀 순회하며 변환
 * - 그 외 원시 값은 그대로 유지
 *
 * @param _req - Express Request (사용하지 않음)
 * @param res - Express Response (res.json을 래핑)
 * @param next - NextFunction
 * @returns void
 *
 * @example
 * // app.ts
 * import { decimalJsonMiddleware } from "@/middlewares/decimal-json.middleware";
 * app.use(decimalJsonMiddleware());
 *
 * // 컨트롤러에서 res.json(adInfo) 호출 시
 * // adInfo.width가 Prisma.Decimal("123.5") 였다면
 * // 응답 본문은 { "width": 123.5, ... } 로 직렬화됨
 */
const isPrismaDecimal = (value: unknown): value is Prisma.Decimal =>
  value instanceof Prisma.Decimal;

/**
 * 값에서 Prisma.Decimal을 number로 재귀 변환한다.
 *
 * `Date`와 다른 내장 전역 객체는 원본 그대로 유지한다 — 일반 객체로 재구성하면
 * `Object.entries(Date)`가 빈 배열을 반환해 `{}`로 붕괴되고, 이후 JSON 직렬화 시
 * 날짜 정보가 모두 소실된다.
 *
 * @param value - 변환할 값
 * @returns Decimal이 number로 변환된 값
 *
 * @example
 * convertDecimal({ width: new Prisma.Decimal("123.5") })
 * // → { width: 123.5 }
 *
 * @example
 * convertDecimal({ createdAt: new Date("2026-09-04T00:00:00Z") })
 * // → { createdAt: Date (원본 유지) }
 */
function convertDecimal(value: unknown): unknown {
  if (isPrismaDecimal(value)) {
    return Number(value);
  }
  if (Array.isArray(value)) {
    return value.map(convertDecimal);
  }
  if (value instanceof Date) {
    return value;
  }
  if (value !== null && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      result[key] = convertDecimal(val);
    }
    return result;
  }
  return value;
}

/**
 * Express 응답의 Prisma.Decimal을 number로 변환하는 미들웨어 팩토리.
 *
 * @returns Express RequestHandler
 */
export function decimalJsonMiddleware(): (req: Request, res: Response, next: NextFunction) => void {
  return (_req: Request, res: Response, next: NextFunction): void => {
    const originalJson = res.json.bind(res);
    res.json = (body: unknown): Response => {
      return originalJson(convertDecimal(body));
    };
    next();
  };
}