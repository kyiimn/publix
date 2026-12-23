import { acquireAdvisoryLock, type Prisma } from "@publix/dtp-db";
import type { AssetPlacementRef } from "./content-scanner";

/** Acquires asset advisory locks in deterministic sorted order to prevent deadlocks with `asset.delete`. */
export const acquireSortedAssetLocks = async (
  tx: Prisma.TransactionClient,
  assetUids: readonly string[],
): Promise<void> => {
  const sorted = [...new Set(assetUids)].sort((a, b) => a.localeCompare(b));
  for (const assetUid of sorted) {
    await acquireAdvisoryLock(tx, `dtp-asset:${assetUid}`);
  }
};

/** Prisma WHERE clause permitting writes when unlocked, expired, null-expiry, or owned by user. */
export const buildWritableLockWhere = (
  userUid: string,
  now: Date,
): Prisma.DocumentWhereInput => ({
  OR: [
    { isLock: false },
    { lockExpiresAt: null },
    { lockExpiresAt: { lte: now } },
    { lockUserUid: userUid },
  ],
});

/** Prisma WHERE clause permitting writes only for the exact editor tab session. */
export const buildSessionWritableLockWhere = (
  userUid: string,
  now: Date,
  sessionId: string | undefined,
): Prisma.DocumentWhereInput => ({
  OR: [
    { isLock: false },
    { lockExpiresAt: null },
    { lockExpiresAt: { lte: now } },
    ...(sessionId !== undefined ? [{ lockUserUid: userUid, lockSessionId: sessionId }] : []),
  ],
});

/** Synchronizes derived `AssetPlacement` rows for a document inside an existing transaction. */
export const syncAssetPlacements = async (
  tx: Prisma.TransactionClient,
  companyUid: string,
  documentUid: string,
  validRefs: readonly AssetPlacementRef[],
): Promise<void> => {
  const validFrameIds = validRefs.map((ref) => ref.frameId);
  for (const ref of validRefs) {
    await tx.assetPlacement.upsert({
      where: { documentUid_frameId: { documentUid, frameId: ref.frameId } },
      create: {
        companyUid,
        documentUid,
        frameId: ref.frameId,
        assetUid: ref.assetUid,
        placedVersionNo: ref.placedVersionNo,
      },
      update: {
        assetUid: ref.assetUid,
        placedVersionNo: ref.placedVersionNo,
        companyUid,
      },
    });
  }
  await tx.assetPlacement.deleteMany({
    where: {
      documentUid,
      ...(validFrameIds.length > 0 && { frameId: { notIn: validFrameIds } }),
    },
  });
};

const DEFAULT_PAGE_WIDTH_MM = 210;
const DEFAULT_PAGE_HEIGHT_MM = 297;

/**
 * Creates a minimal valid A4 `DocumentData` JSON payload so newly created
 * documents are renderable. Page specs are owned by document templates, so the
 * empty-document fallback always uses the A4 default rather than edition trim.
 *
 * @returns Minimal A4 `DocumentData` record.
 * @throws This function does not throw.
 */
export const buildMinimalDocumentData = (): Record<string, unknown> => {
  const width = DEFAULT_PAGE_WIDTH_MM;
  const height = DEFAULT_PAGE_HEIGHT_MM;
  return {
    width,
    height,
    columns: 1,
    gap: 0,
    paragraphStyle: {},
    textStyle: {},
    pages: [
      {
        id: "page-1",
        width,
        height,
        columns: 1,
        gap: 0,
        paragraphStyle: {},
        textStyle: {},
        children: [],
      },
    ],
  };
};
