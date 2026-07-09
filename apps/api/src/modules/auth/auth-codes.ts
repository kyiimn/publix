/**
 * Machine-readable error codes for authentication errors.
 *
 * These codes travel over the wire in `{ ok, message, code }` responses
 * so that clients can map them to locale-specific UI messages
 * without parsing English `message` strings.
 *
 * Keep in sync with AUTH.md §8 and layout-ui `getErrorMessage()`.
 */
export const AUTH_CODES = {
  INVALID_CREDENTIALS: "INVALID_CREDENTIALS",
  USER_DISABLED: "USER_DISABLED",
  COMPANY_DISABLED: "COMPANY_DISABLED",
  NO_ROLE: "NO_ROLE",
  USER_NOT_FOUND: "USER_NOT_FOUND",
  TOKEN_EXPIRED: "TOKEN_EXPIRED",
  INVALID_TOKEN: "INVALID_TOKEN",
  INVALID_TOKEN_PAYLOAD: "INVALID_TOKEN_PAYLOAD",
  UNAUTHORIZED: "UNAUTHORIZED",
  REFRESH_TOKEN_REQUIRED: "REFRESH_TOKEN_REQUIRED",
  AUTH_REQUIRED: "AUTH_REQUIRED",
  ADMIN_REQUIRED: "ADMIN_REQUIRED",
} as const;

export type AuthCode = (typeof AUTH_CODES)[keyof typeof AUTH_CODES];