import { describe, expect, it } from "vitest";
import { createUserSchema, updateUserSchema } from "./user.schema.js";

const baseUser = { password: "password123", companyRole: "MEMBER" as const };

describe("user identity constraints", () => {
  it("accepts CTS-length login IDs and names", () => {
    expect(createUserSchema.safeParse({
      ...baseUser,
      loginId: "l".repeat(128),
      name: "n".repeat(128),
    }).success).toBe(true);
    expect(updateUserSchema.safeParse({ name: "n".repeat(128) }).success).toBe(true);
  });

  it("rejects login IDs and names longer than CTS limits", () => {
    expect(createUserSchema.safeParse({ ...baseUser, loginId: "l".repeat(129), name: "User" }).success).toBe(false);
    expect(createUserSchema.safeParse({ ...baseUser, loginId: "login", name: "n".repeat(129) }).success).toBe(false);
    expect(updateUserSchema.safeParse({ name: "n".repeat(129) }).success).toBe(false);
  });
});
