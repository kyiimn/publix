import type { Prisma } from "../generated/client.js";

/** Serialize document content pointer swaps with storage reads across API and workers. */
export const acquireDocumentContentLock = async (
  tx: Prisma.TransactionClient,
  documentUid: string,
): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`dtp-document-content:${documentUid}`}::text))`;
};
