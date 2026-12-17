import type { DtpRole, PermissionEffect } from "./role.enum.js";

/** Response type for a role assignment. */
export type RoleAssignmentResponse = {
  uid: string;
  companyUid: string;
  userUid: string | null;
  deptUid: string | null;
  titleUid: string | null;
  editionUid: string | null;
  role: DtpRole;
  effect: PermissionEffect;
  createdAt: string;
};

/** List wrapper for role assignment lists. */
export type RoleAssignmentListResponse = {
  items: RoleAssignmentResponse[];
  total: number;
  page?: number;
  limit?: number;
};
