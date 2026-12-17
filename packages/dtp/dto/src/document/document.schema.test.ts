import { describe, expect, it } from "vitest";
import { contentPutSchema } from "./document.schema.js";
import type { OutputJobResponse } from "../output-job/output-job.response.js";

describe("contentPutSchema", () => {
  it("rejects non-object data", () => {
    expect(
      contentPutSchema.safeParse({ data: "not-object", baseVersion: 1 }).success,
    ).toBe(false);
    expect(
      contentPutSchema.safeParse({ data: null, baseVersion: 1 }).success,
    ).toBe(false);
    expect(
      contentPutSchema.safeParse({ data: [1, 2, 3], baseVersion: 1 }).success,
    ).toBe(false);
  });

  it("rejects baseVersion 0", () => {
    expect(
      contentPutSchema.safeParse({ data: {}, baseVersion: 0 }).success,
    ).toBe(false);
  });

  it("accepts a valid content payload", () => {
    const result = contentPutSchema.safeParse({
      data: { pages: [] },
      baseVersion: 1,
    });
    expect(result.success).toBe(true);
  });
});

describe("output-job response compile contract", () => {
  it("types bytes as bigint | null", () => {
    const bytes: OutputJobResponse["bytes"] = 9007199254740993n;
    expect(typeof bytes).toBe("bigint");
  });
});
