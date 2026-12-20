import { parseAssetImageUrl } from "@publix/dtp-storage";

export type AssetPlacementRef = {
  frameId: string;
  assetUid: string;
  placedVersionNo: number;
};

const MAX_SCAN_DEPTH = 64;

const readImageUrl = (record: Record<string, unknown>): string | null => {
  if (typeof record["url"] === "string" && record["url"].length > 0) {
    return record["url"];
  }
  if (typeof record["imageUrl"] === "string" && record["imageUrl"].length > 0) {
    return record["imageUrl"];
  }
  return null;
};

/**
 * Walks the whole DocumentData tree (pages, nested frames, tables, masters, spreads)
 * and extracts every `dtp-asset/{assetUid}/{placedVersionNo}` image reference.
 */
export const scanAssetPlacements = (data: unknown): AssetPlacementRef[] => {
  const byFrame = new Map<string, AssetPlacementRef>();
  const visited = new WeakSet<object>();

  const walk = (node: unknown, frameId: string | null, depth: number): void => {
    if (depth > MAX_SCAN_DEPTH || node === null || typeof node !== "object") return;
    if (visited.has(node)) return;
    visited.add(node);

    if (Array.isArray(node)) {
      for (const child of node) {
        walk(child, frameId, depth + 1);
      }
      return;
    }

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
      if (value !== null && typeof value === "object") {
        walk(value, nextFrameId, depth + 1);
      }
    }
  };

  walk(data, null, 0);
  return [...byFrame.values()];
};
