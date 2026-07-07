import { UserInfo, UserToken } from "@/generated/client";

/** User entity without password — safe to return in API responses.
 * Includes companyUid resolved through the user's department. */
export type AuthUserEntity = Omit<UserInfo, "password"> & {
  companyUid: string;
};

/** Token pair returned by login and refresh endpoints. */
export type TokenPair = {
  accessToken: string;
  refreshToken: string;
};