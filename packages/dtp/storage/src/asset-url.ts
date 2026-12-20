export const ASSET_IMAGE_URL_PREFIX = "dtp-asset/";
const ASSET_IMAGE_URL_PATTERN = /^dtp-asset\/([^/]+)\/(\d+)$/;

/** Parses `dtp-asset/{assetUid}/{placedVersionNo}` into structured identifiers. */
export const parseAssetImageUrl = (
  url: string,
): { assetUid: string; placedVersionNo: number } | null => {
  const match = ASSET_IMAGE_URL_PATTERN.exec(url);
  if (!match) return null;
  const assetUid = match[1];
  const versionNoText = match[2];
  if (assetUid === undefined || versionNoText === undefined) return null;
  const placedVersionNo = Number.parseInt(versionNoText, 10);
  if (!Number.isSafeInteger(placedVersionNo) || placedVersionNo < 1) return null;
  return { assetUid, placedVersionNo };
};
