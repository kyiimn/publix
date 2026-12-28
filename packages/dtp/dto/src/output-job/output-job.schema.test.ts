import { describe, expect, it } from "vitest";
import { exportPdfOptionsSchema, inkOverrideSchema } from "./output-job.schema.js";

describe("inkOverrideSchema aliasTo validation", () => {
  it.each(["[None]", "[Paper]", "[Registration]", "[Black]", "All", "None"])(
    "rejects forbidden aliasTo target %s",
    (target) => {
      const result = inkOverrideSchema.safeParse({ aliasTo: target });
      expect(result.success).toBe(false);
    },
  );

  it("accepts a regular spot ink name as aliasTo", () => {
    expect(inkOverrideSchema.safeParse({ aliasTo: "PANTONE 185 C" }).success).toBe(true);
  });

  it("rejects forbidden aliasTo targets inside exportPdfOptionsSchema inkManager", () => {
    for (const target of ["[None]", "[Paper]", "[Registration]", "[Black]", "All", "None"]) {
      const result = exportPdfOptionsSchema.safeParse({
        inkManager: { inks: { SpotA: { aliasTo: target } } },
      });
      expect(result.success).toBe(false);
    }
  });
});
