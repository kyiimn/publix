import { isPrismaError } from "@publix/cts-db";
import { createLogger, HttpError } from "@publix/core";

const logger = createLogger("db-error");

/**
 * Convert Prisma known errors into HttpError for proper HTTP status mapping.
 * - P2002 (unique constraint violation) → 422
 * - P2025 (record not found) → 404
 * Falls back to a generic 400 for other Prisma errors.
 * @param error - The Prisma error to convert
 * @param fieldLabels - Optional human-readable labels for constrained fields (e.g. { loginId: "loginId" })
 * @throws HttpError with the appropriate status code
 */
export function throwPrismaAsHttpError(
  error: unknown,
  fieldLabels?: Record<string, string>,
): never {
  if (isPrismaError(error)) {
    if (error.code === "P2002") {
      const meta = error.meta;
      let rawTarget: unknown;
      if (typeof meta === "object" && meta !== null) {
        if ("target" in meta && meta.target !== undefined) {
          rawTarget = meta.target;
        } else if ("driverAdapterError" in meta && typeof meta.driverAdapterError === "object" && meta.driverAdapterError !== null) {
          const driverErr = meta.driverAdapterError;
          if ("cause" in driverErr && typeof driverErr.cause === "object" && driverErr.cause !== null) {
            const cause = driverErr.cause;
            if ("constraint" in cause && typeof cause.constraint === "object" && cause.constraint !== null) {
              const constraint = cause.constraint;
              if ("fields" in constraint) {
                rawTarget = constraint.fields;
              }
            }
          }
        }
      }
      const fields = Array.isArray(rawTarget)
        ? rawTarget
            .filter((f): f is string => typeof f === "string")
            .map((f) => fieldLabels?.[f] ?? f)
            .join(", ") || "field"
        : typeof rawTarget === "string" && rawTarget.trim().length > 0
          ? fieldLabels?.[rawTarget] ?? rawTarget
          : "field";
      throw new HttpError(422, `이미 존재하는 값입니다: ${fields}`, "DUPLICATE");
    }
    if (error.code === "P2025") {
      throw new HttpError(404, "대상을 찾을 수 없습니다.", "NOT_FOUND");
    }
    logger.error("Prisma error", error);
    throw new HttpError(400, "데이터베이스 오류가 발생했습니다.", "DB_ERROR");
  }
  throw error;
}

/**
 * Maps a controller error to a safe client response without leaking raw internals.
 *
 * @param error - Caught error.
 * @param context - Log context label.
 * @returns HTTP status and a client-safe response body.
 * @throws This function does not throw.
 */
export const handleControllerError = (
  error: unknown,
  context: string,
): { status: number; response: { ok: false; message: string; code?: string } } => {
  logger.error(`[${context}] Error`, error);

  if (error instanceof HttpError) {
    return {
      status: error.status,
      response: { ok: false, message: error.message, ...(error.code ? { code: error.code } : {}) },
    };
  }
  if (isPrismaError(error)) {
    return {
      status: 400,
      response: { ok: false, message: "데이터베이스 오류가 발생했습니다.", code: "DB_ERROR" },
    };
  }
  if (error instanceof Error) {
    return { status: 400, response: { ok: false, message: "요청을 처리할 수 없습니다." } };
  }
  return { status: 500, response: { ok: false, message: "알 수 없는 오류가 발생했습니다." } };
};
