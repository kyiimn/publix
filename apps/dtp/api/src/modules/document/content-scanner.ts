export type AssetPlacementRef = {
  frameId: string;
  assetUid: string;
  placedVersionNo: number;
};

export const ASSET_IMAGE_URL_PREFIX = "dtp-asset/";
const ASSET_IMAGE_URL_PATTERN = /^dtp-asset\/([^/]+)\/(\d+)$/;

export const parseAssetImageUrl = (
  url: string,
): { assetUid: string; placedVersionNo: number } | null => {
  const match = ASSET_IMAGE_URL_PATTERN.exec(url);
  if (!match) return null;
  const assetUid = match[1];
  const versionNoText = match[2];
  if (assetUid === undefined || versionNoText === undefined) return null;
  const placedVersionNo = Number.parseInt(versionNoText, 10);
  if (!Number.isFinite(placedVersionNo)) return null;
  return { assetUid, placedVersionNo };
};

const readImageUrl = (record: Record<string, unknown>): string | null => {
  if (typeof record["url"] === "string") return record["url"];
  if (typeof record["imageUrl"] === "string") return record["imageUrl"];
  return null;
};

/**
 * Walks the whole DocumentData tree (pages, nested frames, tables, masters, spreads)
 * and extracts every `dtp-asset/{assetUid}/{placedVersionNo}` image reference.
 */
export const scanAssetPlacements = (data: unknown): AssetPlacementRef[] => {
  const byFrame = new Map<string, AssetPlacementRef>();

  const walk = (node: unknown, frameId: string | null): void => {
    if (Array.isArray(node)) {
      for (const child of node) {
        walk(child, frameId);
      }
      return;
    }
    if (node === null || typeof node !== "object") return;

    const record = node as Record<string, unknown>;
    const type = record["type"];
    const ownId = typeof record["id"] === "string" ? record["id"] : null;
    const nextFrameId = type === "frame" ? ownId ?? frameId : frameId;

    if (type === "image") {
      const rawUrl = readImageUrl(record);
      const parsed = rawUrl !== null ? parseAssetImageUrl(rawUrl) : null;
      const resolvedFrameId = nextFrameId ?? ownId;
      if (parsed !== null && resolvedFrameId !== null) {
        byFrame.set(resolvedFrameId, {
          frameId: resolvedFrameId,
          assetUid: parsed.assetUid,
          placedVersionNo: parsed.placedVersionNo,
        });
      }
    }

    for (const value of Object.values(record)) {
      if (Array.isArray(value) || (value !== null && typeof value === "object")) {
        walk(value, nextFrameId);
      }
    }
  };

  walk(data, null);
  return [...byFrame.values()];
};
