import { CompanyInfo, CompanyRole } from "@publix/cts-db";

/** Company entity with role fields flattened — safe for API responses */
export type CompanyEntity = Omit<CompanyInfo, "companyRoles" | "mediaInfos" | "deptInfos"> &
  Omit<CompanyRole, "uid" | "companyUid">;