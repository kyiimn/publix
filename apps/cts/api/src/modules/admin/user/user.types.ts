import { UserInfo, UserRole } from "@publix/cts-db";

/** User entity with role fields flattened and dept/company info resolved — password excluded, safe for API responses */
export type UserEntity = Omit<UserInfo, "password"> &
  Omit<UserRole, "uid" | "userUid"> & {
    companyUid: string;
    companyName: string;
    deptName: string;
    mediaName: string | null;
  };