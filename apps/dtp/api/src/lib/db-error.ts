import { isPrismaError } from "@publix/dtp-db";
import { ErrorCode, HttpError } from "@publix/core";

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

export const throwPrismaAsHttpError = (
  error: unknown,
  fieldLabels?: Record<string, string>,
): never => {
  if (isPrismaError(error)) {
    if (error.code === "P2002") {
      const fields = extractDuplicateFields(error.meta, fieldLabels);
      throw new HttpError(422, `Duplicate value for: ${fields}`, ErrorCode.DUPLICATE);
    }
    if (error.code === "P2025") {
      throw new HttpError(404, "Record not found", ErrorCode.NOT_FOUND);
    }
    throw new HttpError(400, `Database error: ${error.message}`, ErrorCode.DB_ERROR);
  }
  throw error;
};
