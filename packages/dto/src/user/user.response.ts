/**
 * Response types for the user domain.
 * `password` is NEVER included in any response.
 * @module user/user.response
 */

/** User role fields included in every user response. */
export type UserRoleResponse = {
  isAdmin: boolean;
  isPlanner: boolean;
  isEditor: boolean;
  isUse: boolean;
};

/** Single user item — password is excluded, role is nested (1:1 UserInfo:UserRole). */
export type UserResponse = {
  uid: string;
  deptUid: string;
  loginId: string;
  name: string;
  email: string | null;
  isUse: boolean;
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
  role: UserRoleResponse;
};

/** List wrapper for GET / */
export type UserListResponse = {
  items: UserResponse[];
  total: number;
  page?: number;
  limit?: number;
};

/** Response for loginId availability check. */
export type CheckLoginIdResponse = {
  available: boolean;
};