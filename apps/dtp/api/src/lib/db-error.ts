import { isPrismaError } from "@publix/dtp-db";
import { createLogger, ErrorCode, HttpError } from "@publix/core";

const logger = createLogger("db-error");

const extractDuplicateFields = (
  meta: unknown,
  fieldLabels?: Record<string, string>,
): string => {
  if (meta !== null && typeof meta === "object") {
    const record = meta as Record<string, unknown>;
    const target = record["target"];
    if (Array.isArray(target) && target.length > 0) {
      return target
        .map((field) => {
          const name = String(field);
          return fieldLabels?.[name] ?? name;
        })
        .join(", ");
    }
    const driverErr = record["driverAdapterError"];
    if (driverErr !== null && typeof driverErr === "object") {
      const cause = (driverErr as Record<string, unknown>)["cause"];
      if (cause !== null && typeof cause === "object") {
        const constraint = (cause as Record<string, unknown>)["constraint"];
        if (constraint !== null && typeof constraint === "object") {
          const fields = (constraint as Record<string, unknown>)["fields"];
          if (Array.isArray(fields) && fields.length > 0) {
            return fields
              .map((field) => {
                const name = String(field);
                return fieldLabels?.[name] ?? name;
              })
              .join(", ");
          }
        }
      }
    }
  }
  return "field";
};

/**
 * Converts a known Prisma error into an HttpError with client-safe Korean messages.
 *
 * @param error - Caught error.
 * @param fieldLabels - Optional human-readable labels for constrained fields.
 * @returns This function never returns.
 * @throws {HttpError} When the error is a known Prisma error.
 */
export const throwPrismaAsHttpError = (
  error: unknown,
  fieldLabels?: Record<string, string>,
): never => {
  if (isPrismaError(error)) {
    if (error.code === "P2002") {
      const fields = extractDuplicateFields(error.meta, fieldLabels);
      throw new HttpError(422, `이미 존재하는 값입니다: ${fields}`, ErrorCode.DUPLICATE);
    }
    if (error.code === "P2025") {
      throw new HttpError(404, "대상을 찾을 수 없습니다.", ErrorCode.NOT_FOUND);
    }
    logger.error("Prisma error", error);
    throw new HttpError(400, "데이터베이스 오류가 발생했습니다.", ErrorCode.DB_ERROR);
  }
  throw error;
};
