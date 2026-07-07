import { UserInfo, UserRole } from "@/generated/client";

/** User entity with role data merged — password excluded, safe for API responses */
export type UserEntity = Omit<UserInfo, "password"> & {
  role: Omit<UserRole, "uid" | "userUid" | "mediaUid">;
};