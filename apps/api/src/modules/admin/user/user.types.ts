import { UserInfo, UserRole } from "@/generated/client";

/** User entity with role fields flattened and dept/company info resolved — password excluded, safe for API responses */
export type UserEntity = Omit<UserInfo, "password"> &
  Omit<UserRole, "uid" | "userUid" | "mediaUid"> & {
    companyUid: string;
    companyName: string;
    deptName: string;
  };