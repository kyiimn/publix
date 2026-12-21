import { prisma } from "@publix/dtp-db";
import type { UserOptionListResponse } from "@publix/dtp-dto";
import type { AuthUserEntity } from "@/modules/auth/auth.types";
import { assertCompanyPlanner } from "@/lib/edition-guard";

/**
 * Lists active users of the caller's company as minimal `{ uid, name }` options.
 *
 * @param companyUid - Caller company UID.
 * @param user - Authenticated caller (must hold company-scoped PLANNER or admin role).
 * @returns Active users ordered by name.
 * @throws {HttpError} 403 `ROLE_DENIED` when the caller lacks PLANNER.
 */
export class UserService {
  listOptions = async (
    companyUid: string,
    user: AuthUserEntity,
  ): Promise<UserOptionListResponse> => {
    await assertCompanyPlanner(user);
    const items = await prisma.user.findMany({
      where: { companyUid, isUse: true },
      select: { uid: true, name: true },
      orderBy: { name: "asc" },
    });
    return { items };
  };
}
