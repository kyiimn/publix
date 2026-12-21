import { z } from "zod";

/** Company-level tenant role values. */
export const COMPANY_ROLE = ["ADMIN", "OPERATOR", "MEMBER"] as const;

/** Company-level tenant role. */
export type CompanyRole = (typeof COMPANY_ROLE)[number];

/** Zod schema for {@link CompanyRole}. */
export const companyRoleSchema = z.enum(COMPANY_ROLE);
