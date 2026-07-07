import { UserInfo } from "@/generated/client";

/** User entity without password — safe for API responses */
export type UserEntity = Omit<UserInfo, "password">;