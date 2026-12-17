import { Prisma } from "../generated/client.js";

/**
 * Type guard for Prisma known request errors.
 *
 * @param error - The caught error of unknown type.
 * @returns `true` when `error` is a `Prisma.PrismaClientKnownRequestError`.
 * @throws This function does not throw; it only performs an `instanceof` check.
 *
 * @example
 * ```ts
 * try {
 *   await prisma.user.create({ data: { ... } });
 * } catch (error: unknown) {
 *   if (isPrismaError(error)) {
 *     // handle Prisma error
 *   }
 * }
 * ```
 */
export const isPrismaError = (
  error: unknown,
): error is Prisma.PrismaClientKnownRequestError => {
  return error instanceof Prisma.PrismaClientKnownRequestError;
};
