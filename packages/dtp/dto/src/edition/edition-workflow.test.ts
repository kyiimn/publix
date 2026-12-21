import { describe, expect, it } from "vitest";
import {
  canPerformEditionAction,
  canTransitionEditionStatus,
  isEditionEditable,
  isEditionImmutable,
} from "./edition-workflow.js";

describe("edition status transitions", () => {
  it("allows exactly the declared transition arrows", () => {
    const allowed: Array<[string, string]> = [
      ["DRAFT", "IN_REVIEW"],
      ["IN_REVIEW", "DRAFT"],
      ["IN_REVIEW", "APPROVED"],
      ["APPROVED", "DRAFT"],
      ["APPROVED", "PUBLISHED"],
      ["PUBLISHED", "ARCHIVED"],
      ["ARCHIVED", "PUBLISHED"],
    ];
    const statuses = [
      "DRAFT",
      "IN_REVIEW",
      "APPROVED",
      "PUBLISHED",
      "ARCHIVED",
    ] as const;

    for (const from of statuses) {
      for (const to of statuses) {
        const expected = allowed.some(
          ([a, b]) => a === from && b === to,
        );
        expect(canTransitionEditionStatus(from, to)).toBe(expected);
      }
    }
    expect(canTransitionEditionStatus("DRAFT", "PUBLISHED")).toBe(false);
    expect(canTransitionEditionStatus("PUBLISHED", "DRAFT")).toBe(false);
  });
});

describe("edition action matrix", () => {
  it("blocks EDITOR EDIT outside DRAFT", () => {
    expect(canPerformEditionAction("EDITOR", "EDIT", "DRAFT")).toBe(true);
    expect(canPerformEditionAction("EDITOR", "EDIT", "IN_REVIEW")).toBe(false);
    expect(canPerformEditionAction("EDITOR", "EDIT", "PUBLISHED")).toBe(false);
  });

  it("allows APPROVER FORK on PUBLISHED", () => {
    expect(canPerformEditionAction("APPROVER", "FORK", "PUBLISHED")).toBe(true);
    expect(canPerformEditionAction("APPROVER", "FORK", "DRAFT")).toBe(false);
  });

  it("allows OUTPUT EXPORT_FINAL only on APPROVED", () => {
    expect(
      canPerformEditionAction("OUTPUT", "EXPORT_FINAL", "APPROVED"),
    ).toBe(true);
    expect(canPerformEditionAction("OUTPUT", "EXPORT_FINAL", "DRAFT")).toBe(
      false,
    );
  });

  it("allows VIEWER VIEW on every status", () => {
    const statuses = [
      "DRAFT",
      "IN_REVIEW",
      "APPROVED",
      "PUBLISHED",
      "ARCHIVED",
    ] as const;
    for (const status of statuses) {
      expect(canPerformEditionAction("VIEWER", "VIEW", status)).toBe(true);
      expect(canPerformEditionAction("VIEWER", "EDIT", status)).toBe(false);
    }
  });

  it("allows PLANNER EDIT only on DRAFT", () => {
    expect(canPerformEditionAction("PLANNER", "EDIT", "DRAFT")).toBe(true);
    expect(canPerformEditionAction("PLANNER", "EDIT", "IN_REVIEW")).toBe(false);
  });

  it("allows PLANNER VIEW on every status but no approval or output actions", () => {
    const statuses = [
      "DRAFT",
      "IN_REVIEW",
      "APPROVED",
      "PUBLISHED",
      "ARCHIVED",
    ] as const;
    for (const status of statuses) {
      expect(canPerformEditionAction("PLANNER", "VIEW", status)).toBe(true);
      expect(canPerformEditionAction("PLANNER", "APPROVE", status)).toBe(false);
      expect(canPerformEditionAction("PLANNER", "PUBLISH", status)).toBe(false);
      expect(canPerformEditionAction("PLANNER", "FORK", status)).toBe(false);
    }
  });
});

describe("immutability and editability", () => {
  it("treats PUBLISHED and ARCHIVED as immutable", () => {
    expect(isEditionImmutable("PUBLISHED")).toBe(true);
    expect(isEditionImmutable("ARCHIVED")).toBe(true);
    expect(isEditionImmutable("DRAFT")).toBe(false);
  });

  it("treats only DRAFT as editable", () => {
    expect(isEditionEditable("DRAFT")).toBe(true);
    expect(isEditionEditable("IN_REVIEW")).toBe(false);
  });
});
