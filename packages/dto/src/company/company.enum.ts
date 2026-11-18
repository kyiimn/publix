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

/**
 * `CompanyRole.mcpLimit` 특수값 — MCP 사용 불가.
 * MCP consent 승인·요청·WS 등록이 전부 차단된다.
 */
export const MCP_LIMIT_DISABLED = -1 as const;

/**
 * `CompanyRole.mcpLimit` 특수값 — 무제한 (컬럼 기본값).
 */
export const MCP_LIMIT_UNLIMITED = 0 as const;