/**
 * Response types for the auth domain.
 * `password` is NEVER included in any response.
 * `refreshToken` is delivered via HttpOnly cookie (path=/auth), never in the response body.
 * @module auth/auth.response
 */

/** Response for POST /auth/login — accessToken in body; refreshToken set as HttpOnly cookie. */
export type LoginResponse = {
  accessToken: string;
};

/** Response for POST /auth/refresh — accessToken in body; refreshToken set as HttpOnly cookie.
 *  The old refresh token cookie is replaced via Set-Cookie header (Refresh Token Rotation). */
export type RefreshResponse = {
  accessToken: string;
};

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
};