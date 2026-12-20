import type { Prisma } from "../generated/client.js";

/** Acquire a 64-bit PostgreSQL transaction-scoped advisory lock derived from a string key. */
export const acquireAdvisoryLock = async (
  tx: Prisma.TransactionClient,
  key: string,
): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(('x' || substr(md5(${key}::text), 1, 16))::bit(64)::bigint)`;
};

/** Serialize document content pointer swaps with storage reads across API and workers. */
export const acquireDocumentContentLock = async (
  tx: Prisma.TransactionClient,
  documentUid: string,
): Promise<void> => {
  await acquireAdvisoryLock(tx, `dtp-document-content:${documentUid}`);
};
