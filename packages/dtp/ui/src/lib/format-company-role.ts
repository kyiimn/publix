import type { CompanyRole } from '@publix/dtp-dto';

const COMPANY_ROLE_LABELS: Record<CompanyRole, string> = {
  ADMIN: '관리자',
  OPERATOR: '운영자',
  MEMBER: '멤버',
};

/**
 * Formats a company role as its Korean display label.
 *
 * @param role - Company role value.
 * @returns Korean label for the role.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * formatCompanyRole('ADMIN'); // '관리자'
 * ```
 */
export const formatCompanyRole = (role: CompanyRole): string => COMPANY_ROLE_LABELS[role];
