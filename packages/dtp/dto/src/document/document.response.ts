/** Response type for a document. */
export type DocumentResponse = {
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
  createdUserUid: string | null;
  updatedUserUid: string | null;
  createdAt: string;
  updatedAt: string;
};

/** Response type for GET document content. */
export type DocumentContentResponse = {
  data: unknown;
  version: number;
};

/** Response type for document lock state. */
export type LockStateResponse = {
  isLockedByOther: boolean;
  lockExpiresAt?: string;
  lockUserName?: string;
};

/** List wrapper for document lists. */
export type DocumentListResponse = {
  items: DocumentResponse[];
  total: number;
  page?: number;
  limit?: number;
};
