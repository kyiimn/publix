import type { CompanyRole } from "../company/company.enum.js";

/**
 * Response type for GET /auth/me and authenticated session consumers.
 * `password` is never included in any response.
 */
export type AuthUserResponse = {
  uid: string;
  loginId: string;
  name: string;
  email: string | null;
  companyUid: string;
  companyName: string;
  deptName: string | null;
  companyRole: CompanyRole;
  mcpLimit: number;
};
