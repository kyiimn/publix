import { describe, expect, it } from "vitest";
import {
  BINDING_TYPE,
  COMPANY_ROLE,
  DTP_ROLE,
  EDITION_STATUS,
  FORK_REASON,
  OUTPUT_JOB_STATUS,
  OUTPUT_JOB_TARGET_TYPE,
  PERMISSION_EFFECT,
  PUBLICATION_TYPE,
  booleanFilterSchema,
  companyRoleSchema,
  dtpRoleSchema,
  editionStatusSchema,
  forkReasonSchema,
  paginationSchema,
  permissionEffectSchema,
  publicationTypeSchema,
} from "./index.js";

describe("packages/dtp/dto barrel smoke test", () => {
  it("re-exports all enums with the expected values", () => {
    expect(COMPANY_ROLE).toEqual(["ADMIN", "OPERATOR", "MEMBER"]);
    expect(PUBLICATION_TYPE).toEqual(["BOOK", "MAGAZINE"]);
    expect(EDITION_STATUS).toEqual([
      "DRAFT",
      "IN_REVIEW",
      "APPROVED",
      "PUBLISHED",
      "ARCHIVED",
    ]);
    expect(FORK_REASON).toEqual(["NEW", "REPRINT", "REVISION"]);
    expect(BINDING_TYPE).toEqual(["PERFECT", "SADDLE_STITCH", "HARDCOVER"]);
    expect(OUTPUT_JOB_STATUS).toEqual([
      "QUEUED",
      "RUNNING",
      "COMPLETED",
      "FAILED",
      "CANCELLED",
    ]);
    expect(OUTPUT_JOB_TARGET_TYPE).toEqual(["BOOK", "DOCUMENT", "BOOK_PACKAGE"]);
    expect(DTP_ROLE).toEqual([
      "VIEWER",
      "EDITOR",
      "REVIEWER",
      "APPROVER",
      "OUTPUT",
      "PLANNER",
    ]);
    expect(PERMISSION_EFFECT).toEqual(["ALLOW", "DENY"]);
  });

  it("re-exports enum schemas and shared pagination", () => {
    expect(companyRoleSchema.parse("ADMIN")).toBe("ADMIN");
    expect(publicationTypeSchema.parse("BOOK")).toBe("BOOK");
    expect(editionStatusSchema.parse("DRAFT")).toBe("DRAFT");
    expect(forkReasonSchema.parse("REVISION")).toBe("REVISION");
    expect(dtpRoleSchema.parse("EDITOR")).toBe("EDITOR");
    expect(dtpRoleSchema.parse("PLANNER")).toBe("PLANNER");
    expect(permissionEffectSchema.parse("DENY")).toBe("DENY");
    expect(paginationSchema.parse({ page: "2", limit: "50" })).toEqual({
      page: 2,
      limit: 50,
    });
    expect(booleanFilterSchema.parse("false")).toBe(false);
  });
});
