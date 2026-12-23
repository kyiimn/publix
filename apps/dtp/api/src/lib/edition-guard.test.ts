import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma, type EditionStatus } from "@publix/dtp-db";
import { ErrorCode } from "@publix/core";
import type { EditionAction } from "@publix/dtp-dto";
import type { AuthUserEntity } from "@/modules/auth/auth.types";
import {
  assertEditionAction,
  assertEditionMutable,
  assertTitleAnyRole,
  assertTitleRole,
  listAssignedTitleUids,
  listViewableEditionUids,
  listViewableTitleUids,
  loadEditionOwned,
  resolveCompanyRoles,
  resolveEditionRoles,
} from "./edition-guard";

const companyUids: string[] = [];
const roleAssignmentUids: string[] = [];

let companyA = "";
let companyB = "";
let titleA = "";
let titleB = "";
let adminUser: AuthUserEntity;
let editorUser: AuthUserEntity;
let noRoleUser: AuthUserEntity;
let viewerUser: AuthUserEntity;
let plannerTitleUser: AuthUserEntity;
let deptUid = "";
let deniedUser: AuthUserEntity;
let companyViewerUser: AuthUserEntity;
let companyPlannerUser: AuthUserEntity;
let titleDeniedByCompanyUser: AuthUserEntity;
const editions: Record<string, string> = {};

const makeAuthUser = (
  uid: string,
  companyUid: string,
  companyRole: "ADMIN" | "OPERATOR" | "MEMBER",
  deptUid: string | null = null,
): AuthUserEntity => ({
  uid,
  loginId: `u-${uid.slice(0, 8)}`,
  name: "Test",
  email: null,
  companyUid,
  deptUid,
  companyName: "Test Company",
  deptName: null,
  companyRole,
  mcpLimit: 0,
  isUse: true,
  createdAt: new Date(),
  updatedAt: new Date(),
});

const createUser = async (
  companyUid: string,
  companyRole: "OPERATOR" | "MEMBER",
  deptUidValue: string | null = null,
): Promise<AuthUserEntity> => {
  const row = await prisma.user.create({
    data: {
      companyUid,
      deptUid: deptUidValue ?? undefined,
      loginId: `guard-${randomUUID()}`,
      password: "x",
      name: "Guard User",
      companyRole,
    },
  });
  return makeAuthUser(row.uid, companyUid, companyRole, deptUidValue);
};

const assign = async (
  userUid: string | null,
  deptUidValue: string | null,
  titleUidValue: string,
  role: "VIEWER" | "EDITOR" | "PLANNER",
  effect: "ALLOW" | "DENY",
): Promise<void> => {
  const row = await prisma.roleAssignment.create({
    data: {
      companyUid: companyA,
      userUid,
      deptUid: deptUidValue,
      titleUid: titleUidValue,
      role,
      effect,
    },
  });
  roleAssignmentUids.push(row.uid);
};

const assignCompany = async (
  userUid: string | null,
  deptUidValue: string | null,
  role: "VIEWER" | "PLANNER",
  effect: "ALLOW" | "DENY",
  companyUid: string,
): Promise<void> => {
  const row = await prisma.roleAssignment.create({
    data: {
      companyUid,
      userUid,
      deptUid: deptUidValue,
      role,
      effect,
    },
  });
  roleAssignmentUids.push(row.uid);
};

const createEdition = async (status: EditionStatus): Promise<string> => {
  const row = await prisma.edition.create({
    data: {
      companyUid: companyA,
      titleUid: titleA,
      name: `Edition ${status} ${randomUUID()}`,
      status,
    },
  });
  return row.uid;
};

beforeAll(async () => {
  const a = await prisma.company.create({ data: { name: `Guard A ${randomUUID()}` } });
  const b = await prisma.company.create({ data: { name: `Guard B ${randomUUID()}` } });
  companyA = a.uid;
  companyB = b.uid;
  companyUids.push(a.uid, b.uid);

  const tA = await prisma.title.create({ data: { companyUid: companyA, name: `Guard Title A ${randomUUID()}` } });
  const tB = await prisma.title.create({ data: { companyUid: companyB, name: `Guard Title B ${randomUUID()}` } });
  titleA = tA.uid;
  titleB = tB.uid;

  const dept = await prisma.dept.create({ data: { companyUid: companyA, name: `Guard Dept ${randomUUID()}` } });
  deptUid = dept.uid;

  adminUser = await createUser(companyA, "OPERATOR");
  editorUser = await createUser(companyA, "MEMBER");
  noRoleUser = await createUser(companyA, "MEMBER");
  viewerUser = await createUser(companyA, "MEMBER");
  plannerTitleUser = await createUser(companyA, "MEMBER");
  deniedUser = await createUser(companyA, "MEMBER", deptUid);

  await assign(editorUser.uid, null, titleA, "EDITOR", "ALLOW");
  await assign(viewerUser.uid, null, titleA, "VIEWER", "ALLOW");
  await assign(plannerTitleUser.uid, null, titleA, "PLANNER", "ALLOW");
  await assign(deniedUser.uid, null, titleA, "EDITOR", "DENY");
  await assign(null, deptUid, titleA, "EDITOR", "ALLOW");

  companyViewerUser = await createUser(companyA, "MEMBER");
  companyPlannerUser = await createUser(companyA, "MEMBER");
  titleDeniedByCompanyUser = await createUser(companyA, "MEMBER");
  await assignCompany(companyViewerUser.uid, null, "VIEWER", "ALLOW", companyA);
  await assignCompany(companyPlannerUser.uid, null, "PLANNER", "ALLOW", companyA);
  await assignCompany(titleDeniedByCompanyUser.uid, null, "VIEWER", "ALLOW", companyA);
  await assign(titleDeniedByCompanyUser.uid, null, titleA, "VIEWER", "DENY");

  for (const status of ["DRAFT", "IN_REVIEW", "APPROVED", "PUBLISHED", "ARCHIVED"] as const) {
    editions[status] = await createEdition(status);
  }
});

afterAll(async () => {
  await prisma.company.deleteMany({ where: { uid: { in: companyUids } } });
});

describe("edition guard", () => {
  it("lets OPERATOR perform every matrix-permitted action and reports IMMUTABLE for PUBLISHED EDIT", async () => {
    const permittedByStatus: Record<EditionStatus, readonly EditionAction[]> = {
      DRAFT: ["VIEW", "EDIT", "REQUEST_REVIEW", "COMMENT", "FORCE_UNLOCK", "EXPORT_PROOF"],
      IN_REVIEW: ["VIEW", "COMMENT", "REJECT", "APPROVE", "FORCE_UNLOCK", "EXPORT_PROOF"],
      APPROVED: ["VIEW", "REJECT", "PUBLISH", "FORCE_UNLOCK", "EXPORT_FINAL"],
      PUBLISHED: ["VIEW", "ARCHIVE", "FORK", "FORCE_UNLOCK", "EXPORT_RERUN"],
      ARCHIVED: ["VIEW", "RESTORE", "FORK", "FORCE_UNLOCK"],
    };
    for (const [status, actions] of Object.entries(permittedByStatus) as Array<
      [EditionStatus, readonly EditionAction[]]
    >) {
      const editionUid = editions[status];
      if (editionUid === undefined) continue;
      for (const action of actions) {
        const result = await assertEditionAction(adminUser, editionUid, action);
        expect(result.edition.uid).toBe(editionUid);
      }
    }

    const draft = editions["DRAFT"]!;
    const passed = await assertEditionAction(adminUser, draft, "EDIT");
    expect(passed.roles.size).toBe(6);

    await expect(assertEditionAction(noRoleUser, editions["DRAFT"]!, "VIEW")).rejects.toMatchObject({
      status: 403,
      code: ErrorCode.ROLE_DENIED,
    });
    await expect(assertEditionAction(editorUser, editions["IN_REVIEW"]!, "EDIT")).rejects.toMatchObject({
      status: 409,
      code: ErrorCode.EDITION_NOT_EDITABLE,
    });
    await expect(assertEditionAction(adminUser, editions["PUBLISHED"]!, "EDIT")).rejects.toMatchObject({
      status: 409,
      code: ErrorCode.EDITION_IMMUTABLE,
    });
    const published = await loadEditionOwned(companyA, editions["PUBLISHED"]!);
    let caught: unknown;
    try {
      assertEditionMutable(published);
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ status: 409, code: ErrorCode.EDITION_IMMUTABLE });
  });

  it("returns 403 ROLE_DENIED for a user with no role", async () => {
    await expect(assertEditionAction(noRoleUser, editions["DRAFT"]!, "EDIT")).rejects.toMatchObject({
      status: 403,
      code: ErrorCode.ROLE_DENIED,
    });
  });

  it("lets higher-specificity User DENY override Dept ALLOW", async () => {
    await expect(assertEditionAction(deniedUser, editions["DRAFT"]!, "EDIT")).rejects.toMatchObject({
      status: 403,
      code: ErrorCode.ROLE_DENIED,
    });
  });

  it("returns 409 EDITION_NOT_EDITABLE for EDITOR EDIT in IN_REVIEW", async () => {
    await expect(assertEditionAction(editorUser, editions["IN_REVIEW"]!, "EDIT")).rejects.toMatchObject({
      status: 409,
      code: ErrorCode.EDITION_NOT_EDITABLE,
    });
  });

  it("returns 409 EDITION_IMMUTABLE for OPERATOR EDIT in PUBLISHED", async () => {
    await expect(assertEditionAction(adminUser, editions["PUBLISHED"]!, "EDIT")).rejects.toMatchObject({
      status: 409,
      code: ErrorCode.EDITION_IMMUTABLE,
    });
  });

  it("assertTitleRole enforces title-scoped roles", async () => {
    await expect(assertTitleRole(viewerUser, titleA, "VIEWER")).resolves.toBeUndefined();
    await expect(assertTitleRole(editorUser, titleA, "VIEWER")).rejects.toMatchObject({
      status: 403,
      code: ErrorCode.ROLE_DENIED,
    });
    await expect(assertTitleRole(editorUser, titleB, "VIEWER")).rejects.toMatchObject({
      status: 404,
      code: ErrorCode.NOT_FOUND,
    });
    await expect(assertTitleRole(deniedUser, titleA, "VIEWER")).rejects.toMatchObject({
      status: 403,
      code: ErrorCode.ROLE_DENIED,
    });
    const otherTitle = await prisma.title.create({
      data: { companyUid: companyA, name: `Guard Other ${randomUUID()}` },
    });
    await expect(assertTitleRole(editorUser, otherTitle.uid, "VIEWER")).rejects.toMatchObject({
      status: 403,
      code: ErrorCode.ROLE_DENIED,
    });
  });

  it("assertTitleAnyRole allows any title role and rejects no role or foreign titles", async () => {
    await expect(assertTitleAnyRole(plannerTitleUser, titleA)).resolves.toBeUndefined();
    await expect(assertTitleAnyRole(viewerUser, titleA)).resolves.toBeUndefined();
    await expect(assertTitleAnyRole(editorUser, titleA)).resolves.toBeUndefined();
    await expect(assertTitleAnyRole(noRoleUser, titleA)).rejects.toMatchObject({
      status: 403,
      code: ErrorCode.ROLE_DENIED,
    });
    await expect(assertTitleAnyRole(deniedUser, titleA)).rejects.toMatchObject({
      status: 403,
      code: ErrorCode.ROLE_DENIED,
    });
    await expect(assertTitleAnyRole(editorUser, titleB)).rejects.toMatchObject({
      status: 404,
      code: ErrorCode.NOT_FOUND,
    });
  });

  it("lists PLANNER-only titles as viewable by any-role read semantics", async () => {
    expect(await listViewableTitleUids(companyA, plannerTitleUser)).toContain(titleA);
  });

  it("lets a company-scoped VIEWER view every edition", async () => {
    const edition = await loadEditionOwned(companyA, editions["DRAFT"]!);
    const roles = await resolveEditionRoles(companyViewerUser, edition);
    expect(roles.has("VIEWER")).toBe(true);
    await expect(assertEditionAction(companyViewerUser, editions["DRAFT"]!, "VIEW")).resolves.toMatchObject({
      edition: { uid: editions["DRAFT"] },
    });
    const viewable = await listViewableEditionUids(companyA, companyViewerUser);
    expect(viewable).toContain(editions["DRAFT"]);
  });

  it("lets a company-scoped PLANNER edit DRAFT but not IN_REVIEW", async () => {
    await expect(assertEditionAction(companyPlannerUser, editions["DRAFT"]!, "EDIT")).resolves.toMatchObject({
      edition: { uid: editions["DRAFT"] },
    });
    await expect(assertEditionAction(companyPlannerUser, editions["IN_REVIEW"]!, "EDIT")).rejects.toMatchObject({
      status: 409,
      code: ErrorCode.EDITION_NOT_EDITABLE,
    });
  });

  it("lets a title-scoped DENY override a company-scoped ALLOW", async () => {
    const edition = await loadEditionOwned(companyA, editions["DRAFT"]!);
    const roles = await resolveEditionRoles(titleDeniedByCompanyUser, edition);
    expect(roles.has("VIEWER")).toBe(false);
  });

  it("resolves company-scoped roles only", async () => {
    expect([...(await resolveCompanyRoles(companyPlannerUser))]).toEqual(["PLANNER"]);
    expect((await resolveCompanyRoles(noRoleUser)).size).toBe(0);
  });

  it("lists all company titles for a member with a company-scoped assignment", async () => {
    const assigned = await listAssignedTitleUids(companyA, companyViewerUser);
    expect(assigned).toContain(titleA);
  });
});
