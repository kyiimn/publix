import { describe, expect, it } from "vitest";
import { createRoleAssignmentSchema } from "./role.schema.js";

const USER_UID = "11111111-1111-4111-8111-111111111111";
const DEPT_UID = "22222222-2222-4222-8222-222222222222";
const TITLE_UID = "33333333-3333-4333-8333-333333333333";
const EDITION_UID = "44444444-4444-4444-8444-444444444444";

describe("createRoleAssignmentSchema XOR validation", () => {
  it("rejects when both userUid and deptUid are provided", () => {
    const result = createRoleAssignmentSchema.safeParse({
      userUid: USER_UID,
      deptUid: DEPT_UID,
      titleUid: TITLE_UID,
      role: "EDITOR",
    });
    expect(result.success).toBe(false);
  });

  it("rejects when neither userUid nor deptUid is provided", () => {
    const result = createRoleAssignmentSchema.safeParse({
      titleUid: TITLE_UID,
      role: "EDITOR",
    });
    expect(result.success).toBe(false);
  });

  it("accepts when only userUid is provided", () => {
    const result = createRoleAssignmentSchema.safeParse({
      userUid: USER_UID,
      editionUid: EDITION_UID,
      role: "EDITOR",
    });
    expect(result.success).toBe(true);
  });

  it("rejects when both titleUid and editionUid are provided", () => {
    const result = createRoleAssignmentSchema.safeParse({
      deptUid: DEPT_UID,
      titleUid: TITLE_UID,
      editionUid: EDITION_UID,
      role: "VIEWER",
    });
    expect(result.success).toBe(false);
  });

  it("accepts when only editionUid is provided", () => {
    const result = createRoleAssignmentSchema.safeParse({
      deptUid: DEPT_UID,
      editionUid: EDITION_UID,
      role: "VIEWER",
    });
    expect(result.success).toBe(true);
  });

  it("accepts company scope when neither titleUid nor editionUid is provided", () => {
    const result = createRoleAssignmentSchema.safeParse({
      userUid: USER_UID,
      role: "PLANNER",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.role).toBe("PLANNER");
    }
  });

  it("accepts PLANNER as a valid role", () => {
    const result = createRoleAssignmentSchema.safeParse({
      userUid: USER_UID,
      titleUid: TITLE_UID,
      role: "PLANNER",
    });
    expect(result.success).toBe(true);
  });

  it("rejects invalid role and effect enum values", () => {
    const invalidRole = createRoleAssignmentSchema.safeParse({
      userUid: USER_UID,
      titleUid: TITLE_UID,
      role: "SUPERADMIN",
    });
    expect(invalidRole.success).toBe(false);

    const invalidEffect = createRoleAssignmentSchema.safeParse({
      userUid: USER_UID,
      titleUid: TITLE_UID,
      role: "EDITOR",
      effect: "MAYBE",
    });
    expect(invalidEffect.success).toBe(false);
  });
});
