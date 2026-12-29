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

  it("enforces printingOrder >= 1 and isValidSpotPlateName on inks/aliasTo with self-alias rejection (WU-P18-05)", () => {
    expect(inkOverrideSchema.safeParse({ printingOrder: 0 }).success).toBe(false);
    expect(inkOverrideSchema.safeParse({ printingOrder: 1 }).success).toBe(true);

    for (const bad of ["cyan", "all", " SpotB ", "Spot/1", "constructor", "default", "Spot\0X"]) {
      expect(inkOverrideSchema.safeParse({ aliasTo: bad }).success).toBe(false);
    }

    expect(
      exportPdfOptionsSchema.safeParse({
        inkManager: { inks: { " SpotA ": {} } },
      }).success,
    ).toBe(false);
    expect(
      exportPdfOptionsSchema.safeParse({
        inkManager: { inks: { constructor: {} } },
      }).success,
    ).toBe(false);
    expect(
      exportPdfOptionsSchema.safeParse({
        inkManager: { inks: { SpotA: { aliasTo: "SpotA" } } },
      }).success,
    ).toBe(false);
    expect(
      exportPdfOptionsSchema.safeParse({
        inkManager: { inks: { SpotA: { aliasTo: "SpotB", printingOrder: 1 } } },
      }).success,
    ).toBe(true);
  });

  it("rejects 2-node and 3-node alias cycles while allowing acyclic chains (WU-P19-05 / W4-L1)", () => {
    expect(
      exportPdfOptionsSchema.safeParse({
        inkManager: {
          inks: {
            SpotA: { aliasTo: "SpotB" },
            SpotB: { aliasTo: "SpotA" },
          },
        },
      }).success,
    ).toBe(false);
    expect(
      exportPdfOptionsSchema.safeParse({
        inkManager: {
          inks: {
            SpotA: { aliasTo: "SpotB" },
            SpotB: { aliasTo: "SpotC" },
            SpotC: { aliasTo: "SpotA" },
          },
        },
      }).success,
    ).toBe(false);
    expect(
      exportPdfOptionsSchema.safeParse({
        inkManager: {
          inks: {
            SpotA: { aliasTo: "SpotB" },
            SpotB: { aliasTo: "SpotC" },
          },
        },
      }).success,
    ).toBe(true);
  });
});
