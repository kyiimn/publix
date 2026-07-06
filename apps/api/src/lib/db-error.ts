import { Prisma } from "@/generated/client";
import { createLogger } from "@paper-gen/core";
import { HttpError } from "./http-error";

const logger = createLogger("db-error");

export function isPrismaError(
  error: unknown,
): error is Prisma.PrismaClientKnownRequestError {
  return error instanceof Prisma.PrismaClientKnownRequestError;
}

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
      const meta = error.meta as { target?: string[] } | undefined;
      const fields = meta?.target?.map((f) => fieldLabels?.[f] ?? f).join(", ") ?? "field";
      throw new HttpError(422, `Duplicate value for: ${fields}`, "DUPLICATE");
    }
    if (error.code === "P2025") {
      throw new HttpError(404, "Record not found", "NOT_FOUND");
    }
    throw new HttpError(400, `Database error: ${error.message}`, "DB_ERROR");
  }
  throw error;
}

export function handleControllerError(error: unknown, context: string): { status: number; response: { ok: false; message: string } } {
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
      response: { ok: false, message: `DB error: ${error.message}` },
    };
  }
  if (error instanceof Error) {
    return { status: 400, response: { ok: false, message: error.message } };
  }
  return { status: 500, response: { ok: false, message: "Unknown error" } };
}