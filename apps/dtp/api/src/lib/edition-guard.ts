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
        { OR: [{ editionUid: edition.uid }, { titleUid: edition.titleUid }] },
      ],
    },
    select: { userUid: true, deptUid: true, titleUid: true, editionUid: true, role: true, effect: true },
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
      AND: [{ OR: buildSubjectOr(user) }, { titleUid }],
    },
    select: { userUid: true, deptUid: true, titleUid: true, editionUid: true, role: true, effect: true },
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
  const candidates = await prisma.edition.findMany({
    where: {
      companyUid,
      ...((user.companyRole !== "OWNER" && user.companyRole !== "ADMIN") && {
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
        ],
      }),
    },
    select: { uid: true, titleUid: true, status: true },
  });
  const viewable: string[] = [];
  for (const edition of candidates) {
    const roles = await resolveEditionRoles(user, {
      ...edition,
      status: edition.status as EditionStatus,
    });
    if ([...roles].some((role) => canPerformEditionAction(role, "VIEW", edition.status as EditionStatus))) {
      viewable.push(edition.uid);
    }
  }
  return viewable;
};

export const listAssignedTitleUids = async (
  companyUid: string,
  user: AuthUserEntity,
): Promise<string[]> => {
  if (user.companyRole === "OWNER" || user.companyRole === "ADMIN") {
    const titles = await prisma.title.findMany({ where: { companyUid }, select: { uid: true } });
    return titles.map((title) => title.uid);
  }
  const candidates = await prisma.roleAssignment.findMany({
    where: { companyUid, OR: buildSubjectOr(user), titleUid: { not: null } },
    select: { titleUid: true },
  });
  const titleUids = [...new Set(candidates.map((row) => row.titleUid).filter((uid): uid is string => uid !== null))];
  const viewable: string[] = [];
  for (const titleUid of titleUids) {
    const roles = await resolveTitleRoles(user, titleUid);
    if (roles.size > 0) viewable.push(titleUid);
  }
  return viewable;
};

export const listViewableTitleUids = async (
  companyUid: string,
  user: AuthUserEntity,
): Promise<string[]> => {
  const assigned = await listAssignedTitleUids(companyUid, user);
  const viewable: string[] = [];
  for (const titleUid of assigned) {
    const roles = await resolveTitleRoles(user, titleUid);
    if (roles.has("VIEWER")) viewable.push(titleUid);
  }
  return viewable;
};

export const assertTitleRole = async (
  user: AuthUserEntity,
  titleUid: string,
  minRole: DtpRole,
): Promise<void> => {
  const roles = await resolveTitleRoles(user, titleUid);
  if (!roles.has(minRole)) {
    throw new HttpError(403, "Role denied for title", ErrorCode.ROLE_DENIED);
  }
};
