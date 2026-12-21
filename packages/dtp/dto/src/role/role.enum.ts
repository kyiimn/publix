import { z } from "zod";

/** Content role values in the DTP permission model (기획·편집·검토·승인·출력 + VIEWER). */
export const DTP_ROLE = [
  "VIEWER",
  "EDITOR",
  "REVIEWER",
  "APPROVER",
  "OUTPUT",
  "PLANNER",
] as const;

/** Content role in the DTP permission model (6 roles including PLANNER). */
export type DtpRole = (typeof DTP_ROLE)[number];

/** Zod schema for {@link DtpRole}. */
export const dtpRoleSchema = z.enum(DTP_ROLE);

/** Permission effect of a role assignment. */
export const PERMISSION_EFFECT = ["ALLOW", "DENY"] as const;

/** Permission effect of a role assignment. */
export type PermissionEffect = (typeof PERMISSION_EFFECT)[number];

/** Zod schema for {@link PermissionEffect}. */
export const permissionEffectSchema = z.enum(PERMISSION_EFFECT);
