/**
 * Response types for the user domain.
 * `password` is NEVER included in any response.
 * Role fields are flattened at top level (no nested `role` object).
 * @module user/user.response
 */

/** Single user item — password is excluded, role fields are flattened at top level. */
export type UserResponse = {
  uid: string;
  deptUid: string;
  companyUid: string;
  companyName: string;
  deptName: string;
  loginId: string;
  name: string;
  email: string | null;
  isAdmin: boolean;
  isPlanner: boolean;
  isEditor: boolean;
  isAd: boolean;
  isPrintControl: boolean;
  isUse: boolean;
  mediaUid: string | null;
  mediaName: string | null;
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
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