import { describe, expect, it } from "vitest";
import { createCompanySchema, updateCompanyLimitSchema, updateCompanySchema } from "./company.schema.js";

describe("company name constraints", () => {
  it("accepts the CTS maximum of 128 characters", () => {
    expect(createCompanySchema.safeParse({ name: "a".repeat(128) }).success).toBe(true);
    expect(updateCompanySchema.safeParse({ name: "a".repeat(128) }).success).toBe(true);
  });

  it("rejects names longer than the CTS maximum", () => {
    expect(createCompanySchema.safeParse({ name: "a".repeat(129) }).success).toBe(false);
    expect(updateCompanySchema.safeParse({ name: "a".repeat(129) }).success).toBe(false);
  });

  it("rejects negative storage limits", () => {
    expect(createCompanySchema.safeParse({ name: "Company", storageBytes: -1n }).success).toBe(false);
    expect(updateCompanyLimitSchema.safeParse({ storageBytes: -1n }).success).toBe(false);
  });
});
