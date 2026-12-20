/** Response type for a company. */
export type CompanyResponse = {
  uid: string;
  name: string;
  createdAt: string;
  updatedAt: string;
};

/**
 * Response type for company limits.
 * `storageBytes` is a bigint and must be serialized with `bigintJson`.
 */
export type CompanyLimitResponse = {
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

/**
 * System bootstrap company response — company row with its limits row.
 * `limit.storageBytes` is a bigint and must be serialized with `bigintJson`.
 */
export type SystemCompanyResponse = CompanyResponse & {
  limit: CompanyLimitResponse | null;
};

/** List wrapper for system company lists. */
export type CompanyListResponse = {
  items: SystemCompanyResponse[];
  total: number;
  page?: number;
  limit?: number;
};
