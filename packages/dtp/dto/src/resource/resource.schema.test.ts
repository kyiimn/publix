import {
  PDFX1A_FLATTEN_DPI_RANGE_MESSAGE,
  PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE,
} from "@publix/dto";
import { describe, expect, it } from "vitest";
import {
  createOutputPresetSchema,
  updateOutputPresetSchema,
} from "./resource.schema.js";

describe("resource.schema output preset flatten validation", () => {
  it("emits Korean range error messages for invalid pdfx1aFlattenDpi on create and update", () => {
    for (const invalidDpi of [Number.NaN, "300", 71, 2401, 300.5, -1]) {
      const createResult = createOutputPresetSchema.safeParse({
        name: "프리셋",
        enablePressPdf: true,
        pdfStandard: "PDFX1A",
        pdfx4OutputIntent: "fogra39",
        pdfx1aFlattenDpi: invalidDpi,
      });
      expect(createResult.success).toBe(false);
      if (!createResult.success) {
        expect(createResult.error.issues[0]?.message).toBe(
          PDFX1A_FLATTEN_DPI_RANGE_MESSAGE,
        );
      }

      const updateResult = updateOutputPresetSchema.safeParse({
        pdfx1aFlattenDpi: invalidDpi,
      });
      expect(updateResult.success).toBe(false);
      if (!updateResult.success) {
        expect(updateResult.error.issues[0]?.message).toBe(
          PDFX1A_FLATTEN_DPI_RANGE_MESSAGE,
        );
      }
    }
  });

  it("emits Korean range error messages for invalid pdfx1aFlattenQuality on create and update", () => {
    for (const invalidQuality of [Number.NaN, "100", -1, 101, 50.5]) {
      const createResult = createOutputPresetSchema.safeParse({
        name: "프리셋",
        enablePressPdf: true,
        pdfStandard: "PDFX1A",
        pdfx4OutputIntent: "fogra39",
        pdfx1aFlattenQuality: invalidQuality,
      });
      expect(createResult.success).toBe(false);
      if (!createResult.success) {
        expect(createResult.error.issues[0]?.message).toBe(
          PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE,
        );
      }

      const updateResult = updateOutputPresetSchema.safeParse({
        pdfx1aFlattenQuality: invalidQuality,
      });
      expect(updateResult.success).toBe(false);
      if (!updateResult.success) {
        expect(updateResult.error.issues[0]?.message).toBe(
          PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE,
        );
      }
    }
  });

  it("accepts boundary integer values and null for flatten fields", () => {
    const parsedCreate = createOutputPresetSchema.parse({
      name: "프리셋",
      enablePressPdf: true,
      pdfStandard: "PDFX1A",
      pdfx4OutputIntent: "fogra39",
      pdfx1aFlattenDpi: 72,
      pdfx1aFlattenQuality: 0,
    });
    expect(parsedCreate.pdfx1aFlattenDpi).toBe(72);
    expect(parsedCreate.pdfx1aFlattenQuality).toBe(0);

    const parsedUpdateNull = updateOutputPresetSchema.parse({
      pdfx1aFlattenDpi: null,
      pdfx1aFlattenQuality: null,
    });
    expect(parsedUpdateNull.pdfx1aFlattenDpi).toBeNull();
    expect(parsedUpdateNull.pdfx1aFlattenQuality).toBeNull();
  });
});
