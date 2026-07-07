import { CompanyInfo, CompanyRole } from "@/generated/client";

/** Company entity with role fields flattened — safe for API responses */
export type CompanyEntity = Omit<CompanyInfo, "companyRoles" | "mediaInfos" | "deptInfos"> &
  Omit<CompanyRole, "uid" | "companyUid">;