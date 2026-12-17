import { z } from "zod";

/** Content role values in the DTP 5-stage permission model. */
export const DTP_ROLE = [
  "VIEWER",
  "EDITOR",
  "REVIEWER",
  "APPROVER",
  "OUTPUT",
] as const;

/** Content role in the DTP 5-stage permission model. */
export type DtpRole = (typeof DTP_ROLE)[number];

/** Zod schema for {@link DtpRole}. */
export const dtpRoleSchema = z.enum(DTP_ROLE);

/** Permission effect of a role assignment. */
export const PERMISSION_EFFECT = ["ALLOW", "DENY"] as const;

/** Permission effect of a role assignment. */
export type PermissionEffect = (typeof PERMISSION_EFFECT)[number];

/** Zod schema for {@link PermissionEffect}. */
export const permissionEffectSchema = z.enum(PERMISSION_EFFECT);
