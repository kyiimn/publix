import type { NextFunction } from "express";

/**
 * Unwraps a Zod `safeParse` result, forwarding validation errors to Express
 * middleware and returning `null` so controllers can exit early.
 *
 * @param result - Result returned by `schema.safeParse(...)`.
 * @param next - Express `next` callback.
 * @returns Parsed data when valid, or `null` after forwarding the error.
 * @throws This function does not throw.
 */
export const parseOrNext = <T>(
  result: { success: true; data: T } | { success: false; error: unknown },
  next: NextFunction,
): T | null => {
  if (!result.success) {
    next(result.error);
    return null;
  }
  return result.data;
};
