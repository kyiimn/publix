import {
  PDFX1A_FLATTEN_DPI_RANGE_MESSAGE,
  PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE,
} from "@publix/dto";
import { describe, expect, it } from "vitest";
import {
  DTP_PDFX1A_VERSION_INVALID_MESSAGE,
  createOutputPresetSchema,
  normalizeDtpPdfx1aVersionValue,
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

describe("resource.schema output preset pdfx1aVersion validation", () => {
  const baseCreate = {
    name: "프리셋",
    enablePressPdf: true,
    pdfStandard: "PDFX1A" as const,
    pdfx4OutputIntent: "fogra39" as const,
  };

  it("accepts valid pdfx1aVersion values, null, and omission on create and update", () => {
    for (const version of ["2001", "2003"] as const) {
      const createResult = createOutputPresetSchema.parse({
        ...baseCreate,
        pdfx1aVersion: version,
      });
      expect(createResult.pdfx1aVersion).toBe(version);

      const updateResult = updateOutputPresetSchema.parse({ pdfx1aVersion: version });
      expect(updateResult.pdfx1aVersion).toBe(version);
    }

    expect(
      createOutputPresetSchema.parse({ ...baseCreate, pdfx1aVersion: null }).pdfx1aVersion,
    ).toBeNull();
    expect(updateOutputPresetSchema.parse({ pdfx1aVersion: null }).pdfx1aVersion).toBeNull();
    expect(createOutputPresetSchema.parse(baseCreate).pdfx1aVersion).toBeUndefined();
    expect(updateOutputPresetSchema.parse({}).pdfx1aVersion).toBeUndefined();
  });

  it("rejects unknown pdfx1aVersion values with the Korean validation message", () => {
    const createResult = createOutputPresetSchema.safeParse({
      ...baseCreate,
      pdfx1aVersion: "2005",
    });
    expect(createResult.success).toBe(false);
    if (!createResult.success) {
      expect(createResult.error.issues[0]?.message).toBe(
        DTP_PDFX1A_VERSION_INVALID_MESSAGE,
      );
    }

    const updateResult = updateOutputPresetSchema.safeParse({ pdfx1aVersion: "2005" });
    expect(updateResult.success).toBe(false);
    if (!updateResult.success) {
      expect(updateResult.error.issues[0]?.message).toBe(
        DTP_PDFX1A_VERSION_INVALID_MESSAGE,
      );
    }
  });
});

describe("normalizeDtpPdfx1aVersionValue", () => {
  it("normalizes nullish and valid values", () => {
    expect(normalizeDtpPdfx1aVersionValue(null)).toBeNull();
    expect(normalizeDtpPdfx1aVersionValue(undefined)).toBeNull();
    expect(normalizeDtpPdfx1aVersionValue("2001")).toBe("2001");
    expect(normalizeDtpPdfx1aVersionValue("2003")).toBe("2003");
  });

  it("throws on unknown non-null values with context", () => {
    expect(() => normalizeDtpPdfx1aVersionValue("2005", "uid=preset-1")).toThrow(
      /지원하지 않는 pdfx1aVersion 값입니다: 2005 \(uid=preset-1\)/,
    );
  });
});
