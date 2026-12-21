import type { CompanyRole } from "../company/company.enum.js";

/** Response type for a user. `password` is never included. */
export type UserResponse = {
  uid: string;
  companyUid: string;
  companyName: string;
  deptUid: string | null;
  deptName: string | null;
  loginId: string;
  name: string;
  email: string | null;
  companyRole: CompanyRole;
  isUse: boolean;
  createdAt: string;
  updatedAt: string;
};

/** List wrapper for user lists. */
export type UserListResponse = {
  items: UserResponse[];
  total: number;
  page?: number;
  limit?: number;
};

/** Minimal user option for assignment pickers. */
export type UserOptionResponse = {
  uid: string;
  name: string;
};

/** List wrapper for minimal user options. */
export type UserOptionListResponse = {
  items: UserOptionResponse[];
};
