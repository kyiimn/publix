import { isPrismaError } from "@publix/dtp-db";
import { ErrorCode, HttpError } from "@publix/core";

export const throwPrismaAsHttpError = (
  error: unknown,
  fieldLabels?: Record<string, string>,
): never => {
  if (isPrismaError(error)) {
    if (error.code === "P2002") {
      const meta = error.meta as { target?: string[] } | undefined;
      const fields = meta?.target?.map((f) => fieldLabels?.[f] ?? f).join(", ") ?? "field";
      throw new HttpError(422, `Duplicate value for: ${fields}`, ErrorCode.DUPLICATE);
    }
    if (error.code === "P2025") {
      throw new HttpError(404, "Record not found", ErrorCode.NOT_FOUND);
    }
    throw new HttpError(400, `Database error: ${error.message}`, ErrorCode.DB_ERROR);
  }
  throw error;
};
