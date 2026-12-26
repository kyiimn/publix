import { z } from "zod";
import {
  dtpRoleSchema,
  permissionEffectSchema,
} from "./role.enum.js";
import { paginationSchema } from "../shared/pagination.schema.js";

const roleAssignmentBaseSchema = z.object({
  userUid: z.string().uuid().nullable().optional(),
  deptUid: z.string().uuid().nullable().optional(),
  titleUid: z.string().uuid().nullable().optional(),
  editionUid: z.string().uuid().nullable().optional(),
  role: dtpRoleSchema,
  effect: permissionEffectSchema.default("ALLOW"),
});

type RoleAssignmentSuperRefineContext = z.RefinementCtx;

const refineSubjectXor = (
  data: { userUid?: string | null | undefined; deptUid?: string | null | undefined },
  ctx: RoleAssignmentSuperRefineContext,
): void => {
  const count =
    (data.userUid !== undefined && data.userUid !== null ? 1 : 0) +
    (data.deptUid !== undefined && data.deptUid !== null ? 1 : 0);
  if (count === 1) {
    return;
  }
  ctx.addIssue({
    code: "custom",
    message: "userUid와 deptUid 중 정확히 하나를 지정해야 합니다",
    path: count === 0 ? ["userUid"] : ["userUid", "deptUid"],
  });
};

const refineScopeAtMostOne = (
  data: { titleUid?: string | null | undefined; editionUid?: string | null | undefined },
  ctx: RoleAssignmentSuperRefineContext,
): void => {
  const count =
    (data.titleUid !== undefined && data.titleUid !== null ? 1 : 0) +
    (data.editionUid !== undefined && data.editionUid !== null ? 1 : 0);
  if (count <= 1) {
    // 0 = company scope (both null), 1 = title or edition scope
    return;
  }
  ctx.addIssue({
    code: "custom",
    message: "titleUid와 editionUid는 동시에 지정할 수 없습니다",
    path: ["titleUid", "editionUid"],
  });
};

/** Schema for creating a role assignment (subject XOR + scope at most one). */
export const createRoleAssignmentSchema = roleAssignmentBaseSchema.superRefine(
  (data, ctx) => {
    refineSubjectXor(data, ctx);
    refineScopeAtMostOne(data, ctx);
  },
);

/** Schema for updating a role assignment. */
export const updateRoleAssignmentSchema = roleAssignmentBaseSchema
  .partial()
  .superRefine((data, ctx) => {
    if (data.userUid !== undefined || data.deptUid !== undefined) {
      refineSubjectXor(data, ctx);
    }
    if (data.titleUid !== undefined || data.editionUid !== undefined) {
      refineScopeAtMostOne(data, ctx);
    }
  });

/** Schema for listing role assignments. */
export const roleAssignmentListQuerySchema = paginationSchema.extend({
  userUid: z.string().uuid().optional(),
  deptUid: z.string().uuid().optional(),
  titleUid: z.string().uuid().optional(),
  editionUid: z.string().uuid().optional(),
  role: dtpRoleSchema.optional(),
  effect: permissionEffectSchema.optional(),
});

export type CreateRoleAssignmentRequest = z.infer<
  typeof createRoleAssignmentSchema
>;
export type UpdateRoleAssignmentRequest = z.infer<
  typeof updateRoleAssignmentSchema
>;
export type RoleAssignmentListQuery = z.infer<
  typeof roleAssignmentListQuerySchema
>;
