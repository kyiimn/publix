import { Prisma } from "@/generated/client";
import { createLogger } from "@paper-gen/core";

const logger = createLogger("db-error");

export function isPrismaError(
  error: unknown,
): error is Prisma.PrismaClientKnownRequestError {
  return error instanceof Prisma.PrismaClientKnownRequestError;
}

export function handleControllerError(error: unknown, context: string): { status: number; response: { ok: false; message: string } } {
  logger.error(`[${context}] Error`, error);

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