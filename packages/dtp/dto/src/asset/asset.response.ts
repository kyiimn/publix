/** Response type for an asset. */
export type AssetResponse = {
  uid: string;
  companyUid: string;
  titleUid: string | null;
  name: string;
  mimeType: string;
  currentVersionNo: number;
  tags: string[];
  createdUserUid: string | null;
  createdAt: string;
  updatedAt: string;
};

/** Response type for an immutable asset version. `bytes` is serialized with `bigintJson`. */
export type AssetVersionResponse = {
  uid: string;
  assetUid: string;
  versionNo: number;
  origStorageUid: string;
  proxyStorageUid: string;
  skipPathExtraction: boolean;
  widthPx: number;
  heightPx: number;
  dpiX: number | null;
  dpiY: number | null;
  colorSpace: string | null;
  iccProfileName: string | null;
  bytes: bigint;
  sha256: string;
  createdUserUid: string | null;
  createdAt: string;
};

/** Response type for a derived asset placement with drift status. */
export type AssetPlacementResponse = {
  uid: string;
  companyUid: string;
  documentUid: string;
  frameId: string;
  assetUid: string;
  placedVersionNo: number;
  currentVersionNo: number;
  isOutdated: boolean;
  createdAt: string;
  updatedAt: string;
};

/** List wrapper for asset lists. */
export type AssetListResponse = {
  items: AssetResponse[];
  total: number;
  page?: number;
  limit?: number;
};

/** List wrapper for asset version lists. */
export type AssetVersionListResponse = {
  items: AssetVersionResponse[];
  total: number;
};

/** List wrapper for asset placement lists. */
export type AssetPlacementListResponse = {
  items: AssetPlacementResponse[];
  total: number;
};
