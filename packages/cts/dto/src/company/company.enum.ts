/**
 * Shared enums for the company domain.
 * @module company/company.enum
 */

/**
 * Company usage status.
 * Mirrors the `isUse` boolean in a more explicit form for API responses.
 */
export const CompanyStatus = {
  ACTIVE: "ACTIVE",
  INACTIVE: "INACTIVE",
} as const;

export type CompanyStatus = (typeof CompanyStatus)[keyof typeof CompanyStatus];

