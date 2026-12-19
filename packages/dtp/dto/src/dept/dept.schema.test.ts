import { describe, expect, it } from "vitest";
import { createDeptSchema, updateDeptSchema } from "./dept.schema.js";

describe("department name constraints", () => {
  it("accepts the CTS maximum of 128 characters", () => {
    expect(createDeptSchema.safeParse({ name: "d".repeat(128) }).success).toBe(true);
    expect(updateDeptSchema.safeParse({ name: "d".repeat(128) }).success).toBe(true);
  });

  it("rejects names longer than the CTS maximum", () => {
    expect(createDeptSchema.safeParse({ name: "d".repeat(129) }).success).toBe(false);
    expect(updateDeptSchema.safeParse({ name: "d".repeat(129) }).success).toBe(false);
  });
});
