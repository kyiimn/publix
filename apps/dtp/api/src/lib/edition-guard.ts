import { prisma, type Edition } from "@publix/dtp-db";
import { ErrorCode, HttpError } from "@publix/core";
import {
  EDITION_STATUS,
  canPerformEditionAction,
  evaluateEffectiveRoles,
  isEditionEditable,
  isEditionImmutable,
  type DtpRole,
  type EditionAction,
  type EditionStatus,
  type RoleAssignmentLike,
} from "@publix/dtp-dto";
import type { AuthUserEntity } from "@/modules/auth/auth.types";
import { isAdmin } from "./request-guards";

const toAssignmentLike = (row: {
  userUid: string | null;
  deptUid: string | null;
  titleUid: string | null;
  editionUid: string | null;
  role: DtpRole;
  effect: "ALLOW" | "DENY";
}): RoleAssignmentLike => row;

const buildSubjectOr = (user: AuthUserEntity): Array<{ userUid: string } | { deptUid: string }> => [
  { userUid: user.uid },
  ...(user.deptUid !== null ? [{ deptUid: user.deptUid }] : []),
];

const ASSIGNMENT_SELECT = {
  userUid: true,
  deptUid: true,
  titleUid: true,
  editionUid: true,
  role: true,
  effect: true,
} as const;

export const loadEditionOwned = async (
  companyUid: string,
  editionUid: string,
): Promise<Edition> => {
  const edition = await prisma.edition.findUnique({ where: { uid: editionUid } });
  if (!edition || edition.companyUid !== companyUid) {
    throw new HttpError(404, "Edition not found", ErrorCode.NOT_FOUND);
  }
  return edition;
};

export const resolveEditionRoles = async (
  user: AuthUserEntity,
  edition: { uid: string; titleUid: string; status: EditionStatus },
): Promise<ReadonlySet<DtpRole>> => {
  const rows = await prisma.roleAssignment.findMany({
    where: {
      companyUid: user.companyUid,
      AND: [
        { OR: buildSubjectOr(user) },
        {
          OR: [
            { editionUid: edition.uid },
            { titleUid: edition.titleUid },
            { titleUid: null, editionUid: null },
          ],
        },
      ],
    },
    select: ASSIGNMENT_SELECT,
  });
  return evaluateEffectiveRoles(rows.map(toAssignmentLike), {
    userUid: user.uid,
    deptUid: user.deptUid,
    companyRole: user.companyRole,
  });
};

export const assertEditionAction = async (
  user: AuthUserEntity,
  editionUid: string,
  action: EditionAction,
): Promise<{ edition: Edition; roles: ReadonlySet<DtpRole> }> => {
  const edition = await loadEditionOwned(user.companyUid, editionUid);
  const roles = await resolveEditionRoles(user, edition);
  const status = edition.status as EditionStatus;
  const allowed = [...roles].some((role) => canPerformEditionAction(role, action, status));
  if (allowed) {
    return { edition, roles };
  }

  const roleHasActionRule = [...roles].some((role) =>
    EDITION_STATUS.some((candidateStatus) => canPerformEditionAction(role, action, candidateStatus)),
  );
  if (roleHasActionRule) {
    if (action === "EDIT" && isEditionImmutable(status)) {
      throw new HttpError(409, "Edition is immutable", ErrorCode.EDITION_IMMUTABLE);
    }
    throw new HttpError(409, "Edition is not editable in its current status", ErrorCode.EDITION_NOT_EDITABLE);
  }
  throw new HttpError(403, "Role denied for edition action", ErrorCode.ROLE_DENIED);
};

export const assertEditionMutable = (edition: Edition): void => {
  if (isEditionImmutable(edition.status as EditionStatus)) {
    throw new HttpError(409, "Edition is immutable", ErrorCode.EDITION_IMMUTABLE);
  }
};

export const assertEditionEditable = (edition: Edition): void => {
  if (!isEditionEditable(edition.status as EditionStatus)) {
    throw new HttpError(409, "Edition is not editable in its current status", ErrorCode.EDITION_NOT_EDITABLE);
  }
};

export const resolveTitleRoles = async (
  user: AuthUserEntity,
  titleUid: string,
): Promise<ReadonlySet<DtpRole>> => {
  const title = await prisma.title.findUnique({
    where: { uid: titleUid },
    select: { companyUid: true },
  });
  if (!title || title.companyUid !== user.companyUid) {
    throw new HttpError(404, "Title not found", ErrorCode.NOT_FOUND);
  }
  const rows = await prisma.roleAssignment.findMany({
    where: {
      companyUid: user.companyUid,
      AND: [
        { OR: buildSubjectOr(user) },
        { OR: [{ titleUid }, { titleUid: null, editionUid: null }] },
      ],
    },
    select: ASSIGNMENT_SELECT,
  });
  return evaluateEffectiveRoles(rows.map(toAssignmentLike), {
    userUid: user.uid,
    deptUid: user.deptUid,
    companyRole: user.companyRole,
  });
};

export const listViewableEditionUids = async (
  companyUid: string,
  user: AuthUserEntity,
): Promise<string[]> => {
  const admin = isAdmin(user);
  const candidates = await prisma.edition.findMany({
    where: {
      companyUid,
      ...(!admin && {
        OR: [
          {
            title: {
              roleAssignments: {
                some: {
                  companyUid,
                  OR: buildSubjectOr(user),
                  titleUid: { not: null },
                },
              },
            },
          },
          {
            roleAssignments: {
              some: { companyUid, OR: buildSubjectOr(user), editionUid: { not: null } },
            },
          },
          {
            company: {
              roleAssignments: {
                some: {
                  companyUid,
                  OR: buildSubjectOr(user),
                  titleUid: null,
                  editionUid: null,
                },
              },
            },
          },
        ],
      }),
    },
    select: { uid: true, titleUid: true, status: true },
  });
  if (admin || candidates.length === 0) {
    return candidates.map((edition) => edition.uid);
  }

  const editionUids = candidates.map((e) => e.uid);
  const titleUids = [...new Set(candidates.map((e) => e.titleUid))];
  const allRows = await prisma.roleAssignment.findMany({
    where: {
      companyUid,
      AND: [
        { OR: buildSubjectOr(user) },
        {
          OR: [
            { editionUid: { in: editionUids } },
            { titleUid: { in: titleUids } },
            { titleUid: null, editionUid: null },
          ],
        },
      ],
    },
    select: ASSIGNMENT_SELECT,
  });

  const byEdition = new Map<string, RoleAssignmentLike[]>();
  const byTitle = new Map<string, RoleAssignmentLike[]>();
  const companyRows: RoleAssignmentLike[] = [];
  for (const row of allRows) {
    if (row.editionUid !== null) {
      const list = byEdition.get(row.editionUid) ?? [];
      list.push(row);
      byEdition.set(row.editionUid, list);
    }
    if (row.titleUid !== null) {
      const list = byTitle.get(row.titleUid) ?? [];
      list.push(row);
      byTitle.set(row.titleUid, list);
    }
    if (row.titleUid === null && row.editionUid === null) {
      companyRows.push(row);
    }
  }

  const viewable: string[] = [];
  for (const edition of candidates) {
    const editionRows = byEdition.get(edition.uid) ?? [];
    const titleRows = byTitle.get(edition.titleUid) ?? [];
    const roles = evaluateEffectiveRoles([...editionRows, ...titleRows, ...companyRows], {
      userUid: user.uid,
      deptUid: user.deptUid,
      companyRole: user.companyRole,
    });
    const status = edition.status as EditionStatus;
    if ([...roles].some((role) => canPerformEditionAction(role, "VIEW", status))) {
      viewable.push(edition.uid);
    }
  }
  return viewable;
};

const resolveAssignedTitleRolesMap = async (
  companyUid: string,
  user: AuthUserEntity,
): Promise<Map<string, ReadonlySet<DtpRole>>> => {
  const [rows, companyRows] = await Promise.all([
    prisma.roleAssignment.findMany({
      where: { companyUid, OR: buildSubjectOr(user), titleUid: { not: null } },
      select: ASSIGNMENT_SELECT,
    }),
    prisma.roleAssignment.findMany({
      where: {
        companyUid,
        OR: buildSubjectOr(user),
        titleUid: null,
        editionUid: null,
      },
      select: ASSIGNMENT_SELECT,
    }),
  ]);
  const subject = {
    userUid: user.uid,
    deptUid: user.deptUid,
    companyRole: user.companyRole,
  };
  const byTitle = new Map<string, RoleAssignmentLike[]>();
  for (const row of rows) {
    if (row.titleUid === null) continue;
    const list = byTitle.get(row.titleUid) ?? [];
    list.push(row);
    byTitle.set(row.titleUid, list);
  }
  const result = new Map<string, ReadonlySet<DtpRole>>();
  if (companyRows.length > 0) {
    const titles = await prisma.title.findMany({
      where: { companyUid },
      select: { uid: true },
    });
    for (const title of titles) {
      const titleRows = byTitle.get(title.uid) ?? [];
      result.set(
        title.uid,
        evaluateEffectiveRoles([...titleRows, ...companyRows], subject),
      );
    }
  }
  for (const [titleUid, titleRows] of byTitle) {
    if (result.has(titleUid)) continue;
    result.set(titleUid, evaluateEffectiveRoles(titleRows, subject));
  }
  return result;
};

export const resolveCompanyRoles = async (
  user: AuthUserEntity,
): Promise<ReadonlySet<DtpRole>> => {
  const rows = await prisma.roleAssignment.findMany({
    where: {
      companyUid: user.companyUid,
      AND: [
        { OR: buildSubjectOr(user) },
        { titleUid: null, editionUid: null },
      ],
    },
    select: ASSIGNMENT_SELECT,
  });
  return evaluateEffectiveRoles(rows.map(toAssignmentLike), {
    userUid: user.uid,
    deptUid: user.deptUid,
    companyRole: user.companyRole,
  });
};

export const assertCompanyPlanner = async (user: AuthUserEntity): Promise<void> => {
  if (!(await resolveCompanyRoles(user)).has("PLANNER")) {
    throw new HttpError(403, "Company PLANNER role required", ErrorCode.ROLE_DENIED);
  }
};

export const listAssignedTitleUids = async (
  companyUid: string,
  user: AuthUserEntity,
): Promise<string[]> => {
  if (isAdmin(user)) {
    const titles = await prisma.title.findMany({ where: { companyUid }, select: { uid: true } });
    return titles.map((title) => title.uid);
  }
  const rolesMap = await resolveAssignedTitleRolesMap(companyUid, user);
  const assigned: string[] = [];
  for (const [titleUid, roles] of rolesMap) {
    if (roles.size > 0) assigned.push(titleUid);
  }
  return assigned;
};

export const listViewableTitleUids = async (
  companyUid: string,
  user: AuthUserEntity,
): Promise<string[]> => {
  if (isAdmin(user)) {
    const titles = await prisma.title.findMany({ where: { companyUid }, select: { uid: true } });
    return titles.map((title) => title.uid);
  }
  const rolesMap = await resolveAssignedTitleRolesMap(companyUid, user);
  const viewable: string[] = [];
  for (const [titleUid, roles] of rolesMap) {
    if (roles.size > 0) viewable.push(titleUid);
  }
  return viewable;
};

export const assertTitleRole = async (
  user: AuthUserEntity,
  titleUid: string,
  requiredRole: DtpRole,
): Promise<void> => {
  const roles = await resolveTitleRoles(user, titleUid);
  if (!roles.has(requiredRole)) {
    throw new HttpError(403, "Role denied for title", ErrorCode.ROLE_DENIED);
  }
};

/**
 * 타이틀 스코프 읽기 게이트 — 해당 타이틀(또는 회사 공용)에 역할이 1개 이상 있으면 허용한다.
 *
 * @throws 404/NOT_FOUND — 타이틀 미존재 또는 타 회사 타이틀
 * @throws 403/ROLE_DENIED — 유효 역할 없음
 */
export const assertTitleAnyRole = async (
  user: AuthUserEntity,
  titleUid: string,
): Promise<void> => {
  const roles = await resolveTitleRoles(user, titleUid);
  if (roles.size === 0) {
    throw new HttpError(403, "Role denied for title", ErrorCode.ROLE_DENIED);
  }
};
