import { z } from "zod";
import { DeptInfo } from "@/generated/client";
import { uidParamSchema } from "@paper-gen/dto";

export type DeptEntity = DeptInfo;

export const createDeptSchema = z.object({
  deptId: z.number().int().positive(),
  name: z.string().min(1).max(128),
  sort: z.number().int().default(0),
  isUse: z.boolean().default(true),
});

export const updateDeptSchema = z.object({
  name: z.string().min(1).max(128).optional(),
  sort: z.number().int().optional(),
  isUse: z.boolean().optional(),
});

export type CreateDeptInput = z.infer<typeof createDeptSchema>;
export type UpdateDeptInput = z.infer<typeof updateDeptSchema>;
export type DeptUidParam = z.infer<typeof uidParamSchema>;

export { uidParamSchema };