import { describe, expect, it } from "vitest";
import { DTP_ROLE } from "./role.enum.js";
import {
  evaluateEffectiveRoles,
  type RoleAssignmentLike,
} from "./role-evaluator.js";

const makeAssignment = (
  partial: Partial<RoleAssignmentLike> &
    Pick<RoleAssignmentLike, "role" | "effect">,
): RoleAssignmentLike => ({
  userUid: null,
  deptUid: null,
  titleUid: null,
  editionUid: null,
  ...partial,
});

describe("evaluateEffectiveRoles", () => {
  it("returns all five roles for ADMIN and OPERATOR", () => {
    const expected = [...DTP_ROLE].sort();
    for (const companyRole of ["ADMIN", "OPERATOR"] as const) {
      const roles = evaluateEffectiveRoles([], {
        userUid: "user-a",
        deptUid: null,
        companyRole,
      });
      expect([...roles].sort()).toEqual(expected);
    }
  });

  it("applies User > Dept priority at the same scope", () => {
    const assignments = [
      makeAssignment({
        deptUid: "dept-1",
        titleUid: "title-1",
        role: "EDITOR",
        effect: "ALLOW",
      }),
      makeAssignment({
        userUid: "user-a",
        titleUid: "title-1",
        role: "EDITOR",
        effect: "DENY",
      }),
    ];

    const roles = evaluateEffectiveRoles(assignments, {
      userUid: "user-a",
      deptUid: "dept-1",
      companyRole: "MEMBER",
    });

    expect(roles.has("EDITOR")).toBe(false);
  });

  it("allows an edition-specific User rule to override a title-level DENY", () => {
    const assignments = [
      makeAssignment({
        deptUid: "dept-1",
        titleUid: "title-1",
        role: "EDITOR",
        effect: "ALLOW",
      }),
      makeAssignment({
        userUid: "user-a",
        titleUid: "title-1",
        role: "EDITOR",
        effect: "DENY",
      }),
      makeAssignment({
        userUid: "user-a",
        editionUid: "edition-2",
        role: "EDITOR",
        effect: "ALLOW",
      }),
    ];

    const roles = evaluateEffectiveRoles(assignments, {
      userUid: "user-a",
      deptUid: "dept-1",
      companyRole: "MEMBER",
    });

    expect(roles.has("EDITOR")).toBe(true);
  });

  it("applies DENY > ALLOW at the same level", () => {
    const assignments = [
      makeAssignment({
        userUid: "user-a",
        titleUid: "title-1",
        role: "EDITOR",
        effect: "ALLOW",
      }),
      makeAssignment({
        userUid: "user-a",
        titleUid: "title-1",
        role: "EDITOR",
        effect: "DENY",
      }),
    ];

    const roles = evaluateEffectiveRoles(assignments, {
      userUid: "user-a",
      deptUid: null,
      companyRole: "MEMBER",
    });

    expect(roles.has("EDITOR")).toBe(false);
  });

  it("unions roles from independent assignments", () => {
    const assignments = [
      makeAssignment({
        userUid: "user-a",
        titleUid: "title-1",
        role: "VIEWER",
        effect: "ALLOW",
      }),
      makeAssignment({
        userUid: "user-a",
        titleUid: "title-1",
        role: "OUTPUT",
        effect: "ALLOW",
      }),
    ];

    const roles = evaluateEffectiveRoles(assignments, {
      userUid: "user-a",
      deptUid: null,
      companyRole: "MEMBER",
    });

    expect([...roles].sort()).toEqual(["OUTPUT", "VIEWER"]);
  });

  it("returns an empty set when there are no matching assignments", () => {
    const roles = evaluateEffectiveRoles([], {
      userUid: "user-a",
      deptUid: "dept-1",
      companyRole: "MEMBER",
    });

    expect(roles.size).toBe(0);
  });

  it("allows a company-scoped user ALLOW", () => {
    const assignments = [
      makeAssignment({
        userUid: "user-a",
        role: "PLANNER",
        effect: "ALLOW",
      }),
    ];
    const roles = evaluateEffectiveRoles(assignments, {
      userUid: "user-a",
      deptUid: null,
      companyRole: "MEMBER",
    });
    expect(roles.has("PLANNER")).toBe(true);
  });

  it("lets a title-scoped ALLOW override a company-scoped DENY", () => {
    const assignments = [
      makeAssignment({
        userUid: "user-a",
        role: "EDITOR",
        effect: "DENY",
      }),
      makeAssignment({
        userUid: "user-a",
        titleUid: "title-1",
        role: "EDITOR",
        effect: "ALLOW",
      }),
    ];
    const roles = evaluateEffectiveRoles(assignments, {
      userUid: "user-a",
      deptUid: null,
      companyRole: "MEMBER",
    });
    expect(roles.has("EDITOR")).toBe(true);
  });

  it("lets a title-scoped DENY override a company-scoped ALLOW", () => {
    const assignments = [
      makeAssignment({
        userUid: "user-a",
        role: "EDITOR",
        effect: "ALLOW",
      }),
      makeAssignment({
        userUid: "user-a",
        titleUid: "title-1",
        role: "EDITOR",
        effect: "DENY",
      }),
    ];
    const roles = evaluateEffectiveRoles(assignments, {
      userUid: "user-a",
      deptUid: null,
      companyRole: "MEMBER",
    });
    expect(roles.has("EDITOR")).toBe(false);
  });

  it("applies company User > company Dept priority", () => {
    const assignments = [
      makeAssignment({
        deptUid: "dept-1",
        role: "PLANNER",
        effect: "DENY",
      }),
      makeAssignment({
        userUid: "user-a",
        role: "PLANNER",
        effect: "ALLOW",
      }),
    ];
    const roles = evaluateEffectiveRoles(assignments, {
      userUid: "user-a",
      deptUid: "dept-1",
      companyRole: "MEMBER",
    });
    expect(roles.has("PLANNER")).toBe(true);
  });
});
