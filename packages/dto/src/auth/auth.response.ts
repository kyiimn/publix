/**
 * Response types for the auth domain.
 * `password` is NEVER included in any response.
 * @module auth/auth.response
 */

/** Response for POST /auth/login — tokens issued on successful authentication. */
export type LoginResponse = {
  accessToken: string;
  refreshToken: string;
};

/** Response for POST /auth/refresh — new token pair issued (Refresh Token Rotation).
 *  The old refresh token is invalidated; the client must store the new pair. */
export type RefreshResponse = {
  accessToken: string;
  refreshToken: string;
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
  isUse: boolean;
};