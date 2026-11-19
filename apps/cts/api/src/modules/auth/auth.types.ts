import { UserInfo } from "@publix/cts-db";

/** User entity without password — safe to return in API responses.
 * Includes company and department info resolved through the user's department,
 * and role flags from UserRole — resolved from DB on every request
 * so that deactivated users/companies are blocked immediately. */
export type AuthUserEntity = Omit<UserInfo, "password"> & {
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

/** Token pair returned by login and refresh endpoints. */
export type TokenPair = {
  accessToken: string;
  refreshToken: string;
};