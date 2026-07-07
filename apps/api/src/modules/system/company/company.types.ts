import { CompanyInfo, CompanyRole } from "@/generated/client";

/** Company entity with role data merged — safe for API responses */
export type CompanyEntity = CompanyInfo & {
  role: Omit<CompanyRole, "uid" | "companyUid">;
};