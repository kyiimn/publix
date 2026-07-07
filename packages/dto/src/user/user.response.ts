/**
 * Response types for the user domain.
 * `password` is NEVER included in any response.
 * @module user/user.response
 */

/** Single user item — password is excluded. */
export type UserResponse = {
  uid: string;
  deptUid: string;
  loginId: string;
  name: string;
  email: string | null;
  isUse: boolean;
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
};

/** List wrapper for GET / */
export type UserListResponse = {
  items: UserResponse[];
  total: number;
  page: number;
  limit: number;
};