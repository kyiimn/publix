import { z } from "zod";

/** Schema for scoping routes by a `companyUid` path param. */
export const companyScopeParamSchema = z.object({
  companyUid: z.string().uuid(),
});

/** Generic UID path param schema (`/:uid`). */
export const uidParamSchema = z.object({
  uid: z.string().uuid(),
});

export type CompanyScopeParam = z.infer<typeof companyScopeParamSchema>;
export type UidParam = z.infer<typeof uidParamSchema>;
