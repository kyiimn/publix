import { UserInfo, UserToken } from "@/generated/client";

/** User entity without password — safe to return in API responses.
 * Includes companyUid resolved through the user's department,
 * and role flags from UserRole — all embedded in the JWT access token
 * so that verifyAccessToken() can resolve them without extra DB queries. */
export type AuthUserEntity = Omit<UserInfo, "password"> & {
  companyUid: string;
  mediaUid: string | null;
  isAdmin: boolean;
  isPlanner: boolean;
  isEditor: boolean;
  isUse: boolean;
};

/** Token pair returned by login and refresh endpoints. */
export type TokenPair = {
  accessToken: string;
  refreshToken: string;
};