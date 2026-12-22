// Standalone Playwright DTO mirrors — keep in sync with `@publix/dtp-dto` response types.
export type CompanyRoleValue = 'ADMIN' | 'OPERATOR' | 'MEMBER';
export type DtpRoleValue = 'VIEWER' | 'EDITOR' | 'REVIEWER' | 'APPROVER' | 'OUTPUT';
export type EditionStatusValue = 'DRAFT' | 'IN_REVIEW' | 'APPROVED' | 'PUBLISHED' | 'ARCHIVED';
export type OutputJobStatusValue = 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';

export type CompanyLimitDto = {
  uid: string;
  companyUid: string;
  maxTitles: number;
  maxUsers: number;
  storageBytes: bigint;
  maxConcurrentOutputs: number;
  mcpLimit: number;
  createdAt: string;
  updatedAt: string;
};

export type CompanyDto = {
  uid: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  limit: CompanyLimitDto | null;
};

export type UserDto = {
  uid: string;
  companyUid: string;
  companyName: string;
  deptUid: string | null;
  deptName: string | null;
  loginId: string;
  name: string;
  email: string | null;
  companyRole: CompanyRoleValue;
  isUse: boolean;
  createdAt: string;
  updatedAt: string;
};

export type DeptDto = {
  uid: string;
  companyUid: string;
  companyName: string;
  name: string;
  sort: number;
  createdAt: string;
  updatedAt: string;
};

export type TitleDto = {
  uid: string;
  companyUid: string;
  publicationType: 'BOOK' | 'MAGAZINE';
  name: string;
  subtitle: string | null;
  imprint: string | null;
  series: string | null;
  issn: string | null;
  sort: number;
  isUse: boolean;
  createdAt: string;
  updatedAt: string;
};

export type EditionDto = {
  uid: string;
  companyUid: string;
  titleUid: string;
  name: string;
  status: EditionStatusValue;
  printingNo: number | null;
  isbn13: string | null;
  parentEditionUid: string | null;
  forkReason: string | null;
  trimWidthMm: number | null;
  trimHeightMm: number | null;
  bindingType: 'PERFECT' | 'SADDLE_STITCH' | 'HARDCOVER' | null;
  paperThicknessMm: number | null;
  boardThicknessMm: number | null;
  createdAt: string;
  updatedAt: string;
};

export type DocumentDto = {
  uid: string;
  companyUid: string;
  editionUid: string;
  title: string;
  storageUid: string;
  version: number;
  isLock: boolean;
  lockUserUid: string | null;
  lockExpiresAt: string | null;
  assignedUserUid: string | null;
  createdAt: string;
  updatedAt: string;
};

export type DocumentContentDto = {
  data: Record<string, unknown>;
  version: number;
};

export type BookDocumentDto = {
  uid: string;
  documentUid: string;
  title: string;
  sourceRef: string;
  sourceSlotUid: string | null;
  expectedPages: number | null;
  sortOrder: number;
  version: number;
  isLock: boolean;
  lockUserUid: string | null;
  lockUserName: string | null;
  lockExpiresAt: string | null;
};

export type BookDto = {
  uid: string;
  companyUid: string;
  editionUid: string;
  name: string;
  description: string | null;
  version: number;
  styleSourceDocUid: string | null;
  sourceCompositionUid: string | null;
  numberingOptions: Record<string, unknown> | null;
  syncOptions: Record<string, unknown> | null;
  documents: BookDocumentDto[];
  createdAt: string;
  updatedAt: string;
};

export type BookSummaryDto = {
  uid: string;
  companyUid: string;
  editionUid: string;
  name: string;
  description: string | null;
  version: number;
  styleSourceDocUid: string | null;
  sourceCompositionUid: string | null;
  documentCount: number;
  createdAt: string;
  updatedAt: string;
};

export type OutputJobDto = {
  uid: string;
  companyUid: string;
  editionUid: string;
  targetType: 'BOOK' | 'DOCUMENT' | 'BOOK_PACKAGE';
  bookUid: string | null;
  documentUid: string | null;
  outputPresetUid: string | null;
  options: unknown;
  status: OutputJobStatusValue;
  progress: number;
  workerId: string | null;
  heartbeatAt: string | null;
  pdfStorageUid: string | null;
  totalPdfPages: number | null;
  bytes: bigint | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdUserUid: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type OutputJobCreatedDto = {
  jobUid: string;
  status: 'QUEUED';
};

export type FontDto = {
  uid: string;
  companyUid: string;
  titleUid: string | null;
  name: string;
  description: string | null;
  fileName: string;
  fileSize: number;
  extension: string;
  sort: number;
  isUse: boolean;
};

export type ColorDto = {
  uid: string;
  companyUid: string;
  name: string;
  description: string | null;
  c: number;
  m: number;
  y: number;
  k: number;
  sort: number;
  isUse: boolean;
};

export type EffectiveColorDto = {
  name: string;
  c: number;
  m: number;
  y: number;
  k: number;
};

export type ResourceBundleDto = {
  fonts: Array<{
    uid: string;
    name: string;
    fileName: string;
    extension: string;
    fileSize: number;
    sort: number;
  }>;
  colors: EffectiveColorDto[];
  units: Record<string, unknown> | null;
  outputPresets: Array<Record<string, unknown>>;
};

export type AssetDto = {
  uid: string;
  companyUid: string;
  titleUid: string | null;
  name: string;
  mimeType: string;
  currentVersionNo: number;
  tags: string[];
  createdAt: string;
  updatedAt: string;
};

export type AssetVersionDto = {
  uid: string;
  assetUid: string;
  versionNo: number;
  origStorageUid: string;
  proxyStorageUid: string;
  widthPx: number;
  heightPx: number;
  dpiX: number | null;
  dpiY: number | null;
  colorSpace: string | null;
  bytes: bigint;
  sha256: string;
};

export type AssetPlacementDto = {
  uid: string;
  companyUid: string;
  documentUid: string;
  frameId: string;
  assetUid: string;
  placedVersionNo: number;
  currentVersionNo: number;
  isOutdated: boolean;
};

export type RoleAssignmentDto = {
  uid: string;
  companyUid: string;
  userUid: string | null;
  deptUid: string | null;
  titleUid: string | null;
  editionUid: string | null;
  role: DtpRoleValue;
  effect: 'ALLOW' | 'DENY';
};
