import type {
  OutputJobStatus,
  OutputJobTargetType,
} from "../edition/edition.enum.js";

/**
 * Response type for an output job.
 * `bytes` is a bigint (nullable until completion) and must be serialized with `bigintJson`.
 */
export type OutputJobResponse = {
  uid: string;
  companyUid: string;
  editionUid: string;
  targetType: OutputJobTargetType;
  bookUid: string | null;
  documentUid: string | null;
  outputPresetUid: string | null;
  options: unknown;
  status: OutputJobStatus;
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

/** Response type for 202 Accepted document export creation. */
export type OutputJobCreatedResponse = {
  jobUid: string;
  status: "QUEUED";
};

/** List wrapper for output job lists. */
export type OutputJobListResponse = {
  items: OutputJobResponse[];
  total: number;
  page?: number;
  limit?: number;
};
