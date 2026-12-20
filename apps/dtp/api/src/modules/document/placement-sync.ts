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

/** Creates a minimal valid `DocumentData` JSON payload so newly created book docs are renderable. */
export const buildMinimalDocumentData = (
  trimWidthMm?: number | null,
  trimHeightMm?: number | null,
): Record<string, unknown> => {
  const width = trimWidthMm ?? DEFAULT_PAGE_WIDTH_MM;
  const height = trimHeightMm ?? DEFAULT_PAGE_HEIGHT_MM;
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
