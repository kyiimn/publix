/**
 * Response types for the auth domain.
 * `password` is NEVER included in any response.
 * Both accessToken and refreshToken are delivered via HttpOnly cookies (path=/),
 * never in the response body.
 * @module auth/auth.response
 */

/** Response for GET /auth/me — authenticated user's full profile. */
export type MeResponse = {
  uid: string;
  deptUid: string;
  loginId: string;
  name: string;
  email: string | null;
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
  companyUid: string;
  companyName: string;
  deptName: string;
  mediaUid: string | null;
  mediaName: string | null;
  isAdmin: boolean;
  isPlanner: boolean;
  isEditor: boolean;
  isAd: boolean;
  isPrintControl: boolean;
  isUse: boolean;
  mcpLimit: number;
};