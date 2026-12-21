import type { CompanyRole } from "../company/company.enum.js";
import { DTP_ROLE, type DtpRole } from "./role.enum.js";

/** Minimal RoleAssignment shape used by the pure evaluator. */
export type RoleAssignmentLike = {
  userUid: string | null;
  deptUid: string | null;
  titleUid: string | null;
  editionUid: string | null;
  role: DtpRole;
  effect: "ALLOW" | "DENY";
};

/** Subject context of the user whose effective roles are evaluated. */
export type RoleSubjectContext = {
  userUid: string;
  deptUid: string | null;
  companyRole: CompanyRole;
};

type AssignmentLevel = 0 | 1 | 2 | 3 | 4 | 5;

const resolveAssignmentLevel = (
  assignment: RoleAssignmentLike,
): AssignmentLevel => {
  if (assignment.editionUid !== null) {
    return assignment.userUid !== null ? 5 : 4;
  }
  if (assignment.titleUid !== null) {
    return assignment.userUid !== null ? 3 : 2;
  }
  return assignment.userUid !== null ? 1 : 0;
};

const matchesSubject = (
  assignment: RoleAssignmentLike,
  subject: RoleSubjectContext,
): boolean => {
  if (assignment.userUid !== null && assignment.userUid === subject.userUid) {
    return true;
  }
  return (
    assignment.deptUid !== null &&
    subject.deptUid !== null &&
    assignment.deptUid === subject.deptUid
  );
};

/**
 * 6-level permission evaluator including company scope (design §6.3).
 *
 * `assignments` is the candidate list pre-filtered by the caller (service) for
 * the target scope (`editionUid` = target edition or `titleUid` = target title).
 * Pure function — no DB or async work.
 *
 * 1. `ADMIN`/`OPERATOR` receive all roles.
 * 2. Only assignments whose subject matches the user (user or dept) are considered.
 * 3. More specific levels win: (Edition+User 5) > (Edition+Dept 4) >
 *    (Title+User 3) > (Title+Dept 2) > (Company+User 1) > (Company+Dept 0).
 * 4. At the highest matching level, any `DENY` denies the role; lower levels are ignored.
 * 5. Returns the union of allowed roles.
 *
 * @param assignments - Candidate role assignments for the target scope.
 * @param subject - The user's subject context.
 * @returns The set of effective allowed roles.
 * @throws This function does not throw; it is a pure evaluation.
 *
 * @example
 * ```ts
 * const roles = evaluateEffectiveRoles(assignments, {
 *   userUid: 'u1',
 *   deptUid: 'd1',
 *   companyRole: 'MEMBER',
 * });
 * ```
 */
export const evaluateEffectiveRoles = (
  assignments: readonly RoleAssignmentLike[],
  subject: RoleSubjectContext,
): ReadonlySet<DtpRole> => {
  if (subject.companyRole === "ADMIN" || subject.companyRole === "OPERATOR") {
    return new Set<DtpRole>(DTP_ROLE);
  }

  const result = new Set<DtpRole>();

  for (const role of DTP_ROLE) {
    let highestLevel: AssignmentLevel | null = null;
    let denied = false;

    for (const assignment of assignments) {
      if (assignment.role !== role) {
        continue;
      }
      if (!matchesSubject(assignment, subject)) {
        continue;
      }

      const level = resolveAssignmentLevel(assignment);

      if (highestLevel === null || level > highestLevel) {
        highestLevel = level;
        denied = assignment.effect === "DENY";
      } else if (level === highestLevel && assignment.effect === "DENY") {
        denied = true;
      }
    }

    if (highestLevel !== null && !denied) {
      result.add(role);
    }
  }

  return result;
};
